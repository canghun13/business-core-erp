// 키 생성 스크립트의 저장 규칙. 실제 sops와 erp-secrets를 쓰지 않는다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { createAuthSecret } from './auth-secret.mjs';

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-auth-secret-'));
  fs.writeFileSync(path.join(dir, '.sops.yaml'), 'creation_rules: []\n');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const fake = (seen) => (plaintext) => {
  seen.push(plaintext);
  return 'JWT_SECRET=ENC[dummy]\nsops_version=dummy\n';
};
const secretOf = (plaintext) => /^JWT_SECRET=(.+)$/m.exec(plaintext)[1];

test('48바이트 난수를 암호화 입력으로만 넘기고 암호문만 저장한다', () => {
  const seen = [];
  const first = createAuthSecret('home', { dir, encrypt: fake(seen) });
  createAuthSecret('office', { dir, encrypt: fake(seen) });
  assert.equal(Buffer.from(secretOf(seen[0]), 'base64url').length, 48);
  assert.notEqual(secretOf(seen[0]), secretOf(seen[1]));
  assert.match(seen[0], /^AUTH_ENVIRONMENT=home$/m);
  assert.ok(!fs.readFileSync(first, 'utf8').includes(secretOf(seen[0])));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.sops.yaml', 'home.env', 'office.env']);
});

test('있는 파일은 바꾸지 않고 암호화도 하지 않는다', () => {
  fs.writeFileSync(path.join(dir, 'home.env'), 'existing');
  const seen = [];
  assert.throws(() => createAuthSecret('home', { dir, encrypt: fake(seen) }), /이미 있습니다/);
  assert.equal(seen.length, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'home.env'), 'utf8'), 'existing');
});

test('평문이 돌아오거나 암호화가 실패하면 파일을 남기지 않는다', () => {
  assert.throws(() => createAuthSecret('home', { dir, encrypt: (text) => text }), /저장하지 않았/);
  const broken = () => {
    throw new Error('x');
  };
  assert.throws(() => createAuthSecret('home', { dir, encrypt: broken }));
  assert.deepEqual(fs.readdirSync(dir), ['.sops.yaml']);
});

test('dev와 잘못된 이름, 설정 없는 폴더를 거부한다', () => {
  for (const name of [undefined, 'dev', 'Home', '../x', 'a b']) {
    assert.throws(() => createAuthSecret(name, { dir, encrypt: fake([]) }), /환경 이름/);
  }
  fs.rmSync(path.join(dir, '.sops.yaml'));
  assert.throws(() => createAuthSecret('home', { dir, encrypt: fake([]) }), /\.sops\.yaml/);
});
