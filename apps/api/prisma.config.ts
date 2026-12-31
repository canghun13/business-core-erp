import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

const envFile = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

// CLI(schema engine)의 TLS 설정은 앱의 드라이버와 별개다. sslaccept가 없으면 TLS 없이 접속하므로
// DATABASE_SSL=true일 때 인증서 검증을 강제한다.
function cliDatabaseUrl(): string {
  const { DATABASE_URL: raw, DATABASE_SSL: ssl } = process.env;
  // 생성(generate)에는 접속 정보가 필요 없으므로 비어 있어도 된다.
  if (!raw) return '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // Node의 Invalid URL 오류 객체는 입력 원문(비밀번호 포함)을 담는다. cause를 붙이지 않는다.
    throw new Error('DATABASE_URL 형식이 올바르지 않습니다.');
  }
  if (ssl !== 'true') return raw;
  url.searchParams.set('sslaccept', 'strict');
  return url.href;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: cliDatabaseUrl() },
});
