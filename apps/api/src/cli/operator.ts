// 운영자 CLI 진입점. DB 접속값은 주입한 환경 변수로만 받는다.
//   sops exec-env ../erp-secrets/dev.env "npm run operator -- status"
import 'reflect-metadata';
import { HttpException, Logger } from '@nestjs/common';
import { loadConfig } from '../common/config.js';
import { Database } from '../common/database.js';
import { isBusinessAccount } from '../common/db-account.js';
import { parseCommand, runCommand, USAGE } from './commands.js';
import { ask, askSecret, CliError } from './prompt.js';
import { createServices } from './services.js';

/** 메시지에 입력값이나 접속 정보를 담지 않는다. */
function describe(error: unknown): string {
  if (error instanceof CliError) return error.message;
  if (error instanceof HttpException) {
    const body = error.getResponse() as {
      code?: string;
      errors?: { field: string; code: string }[];
    };
    const errors = body.errors?.map((e) => `${e.field} ${e.code}`).join(', ');
    return `거절: ${body.code ?? error.getStatus()}${errors ? ` (${errors})` : ''}`;
  }
  return `실패: ${(error as { code?: string }).code ?? 'unknown'}`;
}

async function main(argv: string[]): Promise<void> {
  const { command } = parseCommand(argv);
  if (command === '' || command === 'help') {
    console.log(USAGE);
    return;
  }
  Logger.overrideLogger(false);
  const config = loadConfig({ ...process.env, JWT_SECRET: '', AUTH_ENVIRONMENT: '' });
  if (!config.database?.ssl || !isBusinessAccount(config.database.url)) {
    throw new CliError(
      '업무 계정(erp_dev)의 DATABASE_URL과 DATABASE_SSL=true가 필요합니다. 접속하지 않았습니다.',
    );
  }
  const database = new Database(config);
  try {
    await runCommand(
      argv,
      {
        ask,
        askSecret,
        print: (line) => console.log(line),
        interactive: process.stdout.isTTY === true,
      },
      createServices(database, 'cli'),
      { web: config.corsOrigins[0] ?? 'http://localhost:5173' },
    );
  } finally {
    await database.onApplicationShutdown();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(describe(error));
  process.exitCode = 1;
}
