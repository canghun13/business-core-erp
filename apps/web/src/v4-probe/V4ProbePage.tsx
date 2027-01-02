// V4 공개 환경 검증용 임시 화면. 시험이 끝나면 이 폴더와 routes.tsx의 한 줄을 지운다(e2e/v4/README.md).
// 계정·비밀번호를 받지 않는다. 토큰은 HttpOnly 쿠키에만 있고 이 화면은 읽지 못한다.
// 임시 경로는 OpenAPI 계약에 넣지 않아 ApiEndpoints를 쓰지 않는다.
import { Button, Space, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { waitForLiveness } from '../shared/api/health';
import { env } from '../shared/env';

const LOCK = 'erp-v4-probe-refresh';
type Action = 'login' | 'refresh' | 'replay' | 'logout';
interface Outcome {
  status: number;
  detail: string;
}

async function call(
  action: Action,
  partitioned: boolean,
  { overlap = false, withHeader = true } = {},
): Promise<Outcome> {
  try {
    const response = await fetch(`${env.apiBaseUrl}/api/v1/v4-probe/${action}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(withHeader && { 'X-Requested-With': 'erp-web' }),
      },
      body: JSON.stringify({ partitioned, overlap }),
    });
    const body = (await response.json()) as {
      status?: unknown;
      reason?: string;
      generation?: number;
    };
    const detail =
      body.reason ??
      (body.generation !== undefined
        ? `세대 ${body.generation}`
        : typeof body.status === 'string'
          ? body.status
          : '');
    return { status: response.status, detail };
  } catch {
    return { status: 0, detail: '응답 없음(네트워크 또는 CORS)' };
  }
}

const text = ({ status, detail }: Outcome) => `${status} ${detail}`;

/** 탭 사이에서도 갱신을 하나씩 보낸다. */
const locked = (partitioned: boolean) =>
  navigator.locks.request(LOCK, () => call('refresh', partitioned, { overlap: true }));

/** 다음 30초 경계까지 남은 시간. */
const untilBoundary = () => 30_000 - (Date.now() % 30_000);

export function V4ProbePage() {
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const started = useRef(false);

  const log = useCallback((line: string) => {
    setLines((previous) => [...previous, `${new Date().toISOString().slice(11, 19)} ${line}`]);
  }, []);

  /** 기대한 상태와 사유가 맞는지 함께 적는다. */
  const check = useCallback(
    (label: string, outcome: Outcome, expected: string) => {
      log(
        `${text(outcome).startsWith(expected) ? '일치  ' : '불일치'} ${label}: ${text(outcome)} (기대 ${expected})`,
      );
    },
    [log],
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      log(`브라우저 ${navigator.userAgent}`);
      log(`web ${window.location.origin} / api ${env.apiBaseUrl}`);
      log(`Web Locks ${'locks' in navigator ? '지원' : '미지원'}`);
      try {
        await waitForLiveness();
        log(`페이지 로드 갱신, Partitioned: ${text(await call('refresh', true))}`);
        log(`페이지 로드 갱신, 대조군: ${text(await call('refresh', false))}`);
      } catch {
        log('API에 연결하지 못했습니다.');
      }
      setBusy(false);
    })();
  }, [log]);

  const run = (task: () => Promise<void>) => async () => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      log(`중단: ${error instanceof Error ? error.name : '알 수 없음'}`);
    } finally {
      setBusy(false);
    }
  };

  // 분당 요청 제한(30회) 안에 들도록 요청 수를 줄였다.
  const auto = async () => {
    log('--- 자동 실행 ---');
    check('대조군 로그인', await call('login', false), '200');
    log(`대조군 갱신(401이면 제3자 쿠키가 막힌 것): ${text(await call('refresh', false))}`);
    check('로그인', await call('login', true), '200');
    check('갱신(회전)', await call('refresh', true), '200 세대 1');
    const pair = await Promise.all([locked(true), locked(true)]);
    log(`동시 갱신(Web Locks, 기대 200·200): ${pair.map(text).join(' / ')}`);
    const raced = await Promise.all([
      call('refresh', true, { overlap: true }),
      call('refresh', true, { overlap: true }),
    ]);
    log(`동시 갱신(잠금 없음, 기대 200과 401 grace): ${raced.map(text).join(' / ')}`);
    check('거절 뒤 갱신', await call('refresh', true), '200');
    check('커스텀 헤더 없는 갱신', await call('refresh', true, { withHeader: false }), '403');
    check('로그아웃', await call('logout', true), '200');
    check('로그아웃 뒤 갱신', await call('refresh', true), '401 no_cookie');
    check('다시 로그인', await call('login', true), '200');
    check('재사용 모의', await call('replay', true), '200 reuse');
    check('계열 폐기 뒤 갱신', await call('refresh', true), '401 revoked');
    check('새로고침 시험용 로그인', await call('login', true), '200');
    log('--- 끝. 이제 새로고침해 "페이지 로드 갱신"을 확인하세요 ---');
  };

  /** 두 탭에서 눌러 두면 다음 30초 경계에 함께 갱신한다. */
  const scheduled = async () => {
    const wait = untilBoundary();
    log(`${Math.ceil(wait / 1000)}초 뒤 잠금 갱신`);
    await new Promise((resolve) => setTimeout(resolve, wait));
    log(`예약 갱신: ${text(await locked(true))}`);
  };

  const single = (label: string, action: Action, partitioned = true) => (
    <Button
      disabled={busy}
      onClick={run(async () => log(`${label}: ${text(await call(action, partitioned))}`))}
    >
      {label}
    </Button>
  );

  return (
    <main style={{ padding: 16 }}>
      <Typography.Title level={3}>V4 쿠키 검증(임시)</Typography.Title>
      <Typography.Paragraph>
        시험 전용 화면입니다. 실제 계정이나 비밀번호를 쓰지 않습니다.
      </Typography.Paragraph>
      <Space wrap>
        <Button type="primary" disabled={busy} onClick={run(auto)}>
          전체 자동 실행
        </Button>
        {single('로그인', 'login')}
        {single('갱신', 'refresh')}
        {single('로그아웃', 'logout')}
        {single('대조군 로그인', 'login', false)}
        {single('대조군 갱신', 'refresh', false)}
        {single('대조군 로그아웃', 'logout', false)}
        <Button disabled={busy} onClick={run(scheduled)}>
          30초 경계에 갱신(두 탭)
        </Button>
        <Button onClick={() => void navigator.clipboard.writeText(lines.join('\n'))}>
          결과 복사
        </Button>
      </Space>
      <pre data-testid="log" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {lines.join('\n')}
      </pre>
    </main>
  );
}
