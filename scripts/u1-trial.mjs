// U1 시험 전용. u6_trial_* 테이블에서만 동작하며 erp_dev로 실행한다. 절차: 10-verification-plan의 U1 복원 절차.
//   node scripts/u1-trial.mjs probe         복원한 UNIQUE·외래키가 위반을 거부하는지 본다. 모두 되돌린다.
//   node scripts/u1-trial.mjs concurrency   덤프 중에 쓴 행이 스냅샷 덤프를 어긋나게 하지 않는지 본다.
// DDL과 삭제는 하지 않는다. 넣은 행은 테이블을 정리할 때 함께 없어진다.
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import {
  devConnect,
  dumpToMemory,
  errorCode,
  planRestore,
  report,
  RestoreError,
} from './restore-db.mjs';

const MAX_WRITES = 300;

const attempt = async (connection, sql, values) => {
  try {
    await connection.query(sql, values);
    return 0;
  } catch (error) {
    return error.errno ?? errorCode(error);
  }
};

/** 위반 문장과 기대하는 오류 번호. 성공해 버려도 rollback으로 남지 않는다. */
export async function probe(connection) {
  const [line] = await connection.query(
    'SELECT tenant_id AS tenant, item_id AS item FROM u6_trial_line LIMIT 1',
  );
  if (!line) throw new RestoreError('확인할 line 행이 없습니다.');
  const { tenant, item } = line;
  const [parent] = await connection.query(
    'SELECT code FROM u6_trial_item WHERE tenant_id = ? AND id = ?',
    [tenant, item],
  );
  const cases = [
    [
      '중복 코드(UNIQUE)',
      1062,
      "INSERT INTO u6_trial_item (tenant_id, id, code, name) VALUES (?, ?, ?, 'probe')",
      [tenant, randomUUID(), parent.code],
    ],
    [
      'line의 부모 없음(FK)',
      1452,
      'INSERT INTO u6_trial_line (tenant_id, id, item_id, qty) VALUES (?, ?, ?, 1)',
      [tenant, randomUUID(), randomUUID()],
    ],
    [
      'balance의 부모 없음(FK)',
      1452,
      'INSERT INTO u6_trial_balance (tenant_id, item_id, qty) VALUES (?, ?, 1)',
      [tenant, randomUUID()],
    ],
    [
      '참조 중인 부모 삭제(RESTRICT)',
      1451,
      'DELETE FROM u6_trial_item WHERE tenant_id = ? AND id = ?',
      [tenant, item],
    ],
  ];
  const results = [];
  for (const [name, expected, sql, values] of cases) {
    await connection.query('START TRANSACTION');
    try {
      results.push({ name, expected, actual: await attempt(connection, sql, values) });
    } finally {
      await connection.query('ROLLBACK');
    }
  }
  return results;
}

/**
 * 쓰기 한 번은 item 1개, line 1개, balance +1을 한 트랜잭션으로 넣는다. 따라서 어느 시점에서든
 * balance.qty = line 수 = item 수 - 1이다. 덤프는 balance, item, line 순으로 읽는다.
 */
export function snapshotState(sql, tenant) {
  const rows = (table) =>
    planRestore(sql)
      .statements.filter((s) => s.kind === 'insert' && s.table === table)
      .filter((s) => s.text.includes(`('${tenant}',`))
      .map((s) => s.text);
  const balance = rows('u6_trial_balance');
  const qty = Number(balance[0]?.match(/,(-?\d+)(?:\.\d+)?\)$/)?.[1]);
  const items = rows('u6_trial_item').length - 1;
  const lines = rows('u6_trial_line').length;
  return { qty, items, lines, consistent: qty === items && qty === lines };
}

export async function concurrency({ env = process.env, connection, dump = dumpToMemory, wait }) {
  const pause = wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const tenant = randomUUID();
  const run = tenant.slice(0, 8);
  const addItem = (id, suffix) =>
    connection.query(
      "INSERT INTO u6_trial_item (tenant_id, id, code, name) VALUES (?, ?, ?, 'u1')",
      [tenant, id, `TEST-${run}-u1-${suffix}`],
    );
  const first = randomUUID();
  await addItem(first, 0);
  await connection.query(
    'INSERT INTO u6_trial_balance (tenant_id, item_id, qty) VALUES (?, ?, 0)',
    [tenant, first],
  );

  let committed = 0;
  let stop = false;
  const writer = (async () => {
    while (!stop && committed < MAX_WRITES) {
      const item = randomUUID();
      await connection.query('START TRANSACTION');
      await addItem(item, committed + 1);
      await connection.query(
        'INSERT INTO u6_trial_line (tenant_id, id, item_id, qty) VALUES (?, ?, ?, 1)',
        [tenant, randomUUID(), item],
      );
      await connection.query(
        'UPDATE u6_trial_balance SET qty = qty + 1 WHERE tenant_id = ? AND item_id = ?',
        [tenant, first],
      );
      await connection.query('COMMIT');
      committed += 1;
      await pause(100);
    }
  })();
  // 실패는 아래의 await writer에서 알린다.
  writer.catch(() => {});

  const observe = async (snapshot) => {
    const before = committed;
    const state = snapshotState(await dump({ env, snapshot }), tenant);
    return { snapshot, before, after: committed, ...state };
  };
  const runs = [];
  try {
    await pause(3_000); // 스냅샷 시점(1초 전)에 이미 커밋한 행이 있게 한다.
    for (let i = 0; i < 3; i += 1) runs.push(await observe(true));
    // 대조군: 스냅샷이 없으면 어긋나야 이 시험이 차이를 잡을 수 있다는 뜻이다.
    for (let i = 0; i < 3; i += 1) {
      runs.push(await observe(false));
      if (!runs.at(-1).consistent) break;
    }
  } finally {
    stop = true;
    await writer;
  }
  return { tenant, committed, runs, verdict: judge(runs) };
}

export function judge(runs) {
  const snapshots = runs.filter((r) => r.snapshot);
  if (snapshots.some((r) => !r.consistent)) return 'FAIL';
  // 덤프 중에 커밋이 있었고, 그 커밋이 결과에 모두 들어가지는 않았어야 배제를 본 것이다.
  const excluded = snapshots.every((r) => r.after > r.before && r.lines < r.after);
  const sensitive = runs.some((r) => !r.snapshot && !r.consistent);
  return excluded && sensitive ? 'PASS' : 'INCONCLUSIVE';
}

async function main(argv) {
  if (argv.length !== 1 || !['probe', 'concurrency'].includes(argv[0])) {
    throw new RestoreError('사용법: u1-trial.mjs probe|concurrency');
  }
  const connection = await devConnect();
  try {
    if (argv[0] === 'probe') {
      const results = await probe(connection);
      for (const { name, expected, actual } of results) {
        console.log(`${expected === actual ? '통과' : '실패'} ${name}: ${actual}`);
      }
      if (results.some((r) => r.expected !== r.actual)) process.exitCode = 1;
    } else {
      const result = await concurrency({ connection });
      console.log(`커밋 ${result.committed}건, 판정 ${result.verdict}`);
      for (const r of result.runs) {
        console.log(
          `${r.snapshot ? '스냅샷' : '대조군'} 덤프: 전 ${r.before} 후 ${r.after}, balance ${r.qty} item ${r.items} line ${r.lines}, ${r.consistent ? '일치' : '불일치'}`,
        );
      }
      if (result.verdict !== 'PASS') process.exitCode = 1;
    }
  } finally {
    await connection.end().catch(() => {});
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(report);
}
