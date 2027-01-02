// 환경별 인증 키를 더해 명령을 실행한다. sops exec-env를 겹쳐 쓰면 PowerShell에서 따옴표가 깨진다.
//   sops exec-env ../erp-secrets/dev.env "node scripts/with-auth.mjs home npm run dev"
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [environment = '', ...command] = process.argv.slice(2);
const file = fileURLToPath(new URL(`../../erp-secrets/${environment}.env`, import.meta.url));

if (!/^[a-z][a-z0-9-]{0,31}$/.test(environment) || environment === 'dev' || !command.length) {
  console.error('사용법: node scripts/with-auth.mjs <환경 이름> <명령>');
  process.exitCode = 1;
} else if (!existsSync(file)) {
  console.error(`erp-secrets/${environment}.env가 없습니다.`);
  process.exitCode = 1;
} else {
  const result = spawnSync('sops', ['exec-env', file, command.join(' ')], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
}
