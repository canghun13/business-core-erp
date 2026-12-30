import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

const envFile = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  // 생성(generate)에는 접속 정보가 필요 없으므로 비어 있어도 된다.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
