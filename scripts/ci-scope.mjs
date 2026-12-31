// CI의 검사 범위를 정한다. 문서만 바뀐 것이 확실할 때만 full=false를 출력한다.
//   node scripts/ci-scope.mjs <기준 커밋>
// 기준 커밋과 HEAD의 트리를 비교한다. 판별하지 못하면 full=true다.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// 저장소 루트와 docs/ 아래의 Markdown만 문서다. 그 밖의 위치는 빌드에 쓰일 수 있다.
const DOC = /^(?:[^/]+|docs\/.+)\.md$/;

export function isDocsOnly(paths) {
  return paths.length > 0 && paths.every((path) => DOC.test(path));
}

export function changedPaths(base, cwd = process.cwd()) {
  // 이름 변경은 삭제와 추가로 펼친다. 코드를 .md로 옮긴 변경이 문서로 보이지 않게 한다.
  const output = execFileSync(
    'git',
    ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--'],
    { cwd, encoding: 'utf8' },
  );
  return output.split('\0').filter(Boolean);
}

function main(base) {
  let full = true;
  try {
    if (!base || /^0+$/.test(base)) throw new Error('기준 커밋이 없습니다.');
    const paths = changedPaths(base);
    console.log(`변경 파일 ${paths.length}개:\n${paths.join('\n')}`);
    full = !isDocsOnly(paths);
  } catch (error) {
    console.log(`변경 범위를 판별하지 못했습니다: ${error.message}`);
  }
  console.log(full ? '전체 검사를 실행합니다.' : '문서만 변경되어 문서 검사만 실행합니다.');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `full=${full}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv[2]);
