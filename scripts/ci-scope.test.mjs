// node --test scripts/ci-scope.test.mjs
// 검사를 건너뛰는 판정이 잘못 넓어지지 않는지 확인한다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDocsOnly } from './ci-scope.mjs';

test('루트와 docs의 Markdown만 바뀌면 문서 변경이다', () => {
  assert.equal(isDocsOnly(['README.md', 'AGENTS.md', 'docs/adr/0001-x.md', 'docs/한글.md']), true);
});

test('그 밖의 파일이 하나라도 있으면 전체 검사다', () => {
  for (const path of [
    'apps/api/src/main.ts',
    'apps/api/src/notice.md',
    'apps/web/src/help.md',
    'e2e/README.md',
    '.github/workflows/ci.yml',
    '.github/pull_request_template.md',
    'scripts/ci-scope.mjs',
    'package.json',
    'package-lock.json',
    'Dockerfile',
    '.dockerignore',
    'docs/diagram.png',
    'docs/example.ts',
    'LICENSE',
  ]) {
    assert.equal(isDocsOnly(['README.md', path]), false, path);
  }
});

test('변경 파일이 없으면 전체 검사다', () => {
  assert.equal(isDocsOnly([]), false);
});

// Render(checksPass)는 커밋의 검사가 하나라도 실패하면 API를 배포하지 않는다. Pages 실패가 API 배포를
// 막으려면 Pages 작업이 같은 check suite에 있고 실패가 숨겨지지 않아야 한다(09-operations.md).
test('Pages 실패가 API 배포를 막는 설정이 유지된다', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  // 다른 워크플로의 검사는 나중에 생길 수 있어, Render가 기다린다고 확인하지 못했다.
  assert.deepEqual(readdirSync(new URL('../.github/workflows', import.meta.url)), ['ci.yml']);
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /^ {2}pages-build:$/m);
  assert.match(ci, /^ {2}pages-deploy:$/m);
  assert.doesNotMatch(ci, /continue-on-error|workflow_run/);
  assert.match(read('render.yaml'), /^ {4}autoDeployTrigger: checksPass\r?$/m);
});
