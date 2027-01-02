// 실행 환경의 JWT_SECRET을 만들어 SOPS 암호화 파일로 저장한다(docs/architecture/11-identity-design.md 5절).
//   node scripts/auth-secret.mjs <환경 이름>      예: home, office
// 평문은 이 프로세스의 메모리와 sops의 표준 입력으로만 지나간다. 값을 출력하지 않고,
// 이미 파일이 있으면 바꾸지 않는다.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SECRETS_DIR = fileURLToPath(new URL('../../erp-secrets/', import.meta.url));

/** 메시지에 값을 넣지 않는 오류. */
export class SecretError extends Error {}

function sopsEncrypt(plaintext, name, cwd) {
  const result = spawnSync(
    'sops',
    ['encrypt', '--filename-override', name, '--input-type', 'dotenv', '--output-type', 'dotenv'],
    { cwd, input: plaintext, encoding: 'utf8', windowsHide: true },
  );
  // sops의 오류 출력은 입력을 담을 수 있어 옮기지 않는다.
  if (result.status !== 0) throw new SecretError(`sops 암호화 실패(종료 코드 ${result.status}).`);
  return result.stdout;
}

export function createAuthSecret(environment, { dir = SECRETS_DIR, encrypt = sopsEncrypt } = {}) {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(environment ?? '') || environment === 'dev') {
    throw new SecretError('환경 이름은 소문자·숫자·- 32자 이하이고 dev가 아니어야 합니다.');
  }
  if (!existsSync(path.join(dir, '.sops.yaml'))) {
    throw new SecretError('erp-secrets의 .sops.yaml을 찾지 못했습니다.');
  }
  const name = `${environment}.env`;
  const target = path.join(dir, name);
  const exists = () => new SecretError(`${name}이 이미 있습니다. 기존 키를 그대로 씁니다.`);
  if (existsSync(target)) throw exists();

  const secret = randomBytes(48).toString('base64url');
  const encrypted = encrypt(`JWT_SECRET=${secret}\nAUTH_ENVIRONMENT=${environment}\n`, name, dir);
  // 암호화되지 않은 결과는 저장하지 않는다.
  if (encrypted.includes(secret) || !encrypted.includes('ENC[') || !encrypted.includes('sops_')) {
    throw new SecretError('암호화 결과가 올바르지 않아 저장하지 않았습니다.');
  }
  try {
    writeFileSync(target, encrypted, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw exists();
    throw error;
  }
  return target;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(`만들었습니다: ${createAuthSecret(process.argv[2])}`);
  } catch (error) {
    console.error(
      error instanceof SecretError ? error.message : `실패: ${error.code ?? 'unknown'}`,
    );
    process.exitCode = 1;
  }
}
