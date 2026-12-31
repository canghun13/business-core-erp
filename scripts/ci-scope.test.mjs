// node --test scripts/ci-scope.test.mjs
// 검사를 건너뛰는 판정이 잘못 넓어지지 않는지 확인한다.
import assert from 'node:assert/strict';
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
