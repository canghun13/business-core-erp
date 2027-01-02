// 운영자 CLI의 명령. 입력과 출력은 주입받아 시험한다.
import { parseArgs } from 'node:util';
import { BodyPipe, fields, type StringRule } from '../common/validation.js';
import type { InvitationService } from '../identity/invitation.service.js';
import { tokenFromLink } from '../identity/links.js';
import type { PasswordService } from '../identity/password.service.js';
import type { PlatformService } from '../platform/platform.service.js';
import { CliError } from './prompt.js';

export const USAGE = `운영자 CLI. 비밀번호와 링크는 명령 인자로 받지 않고 입력창에서 받습니다.

  status                          관리자 수와 테넌트 목록(읽기 전용)
  admin create                    플랫폼 관리자 생성        [--email]
  admin reset-password            플랫폼 관리자 비밀번호    [--email]
  tenant create                   테넌트 개설               [--admin --code --name --type NORMAL|TEST]
  invite create                   테넌트 관리자 초대 링크   [--admin --tenant --email --web --reissue]
  invite revoke                   대기 초대 취소            [--admin --tenant --email]
  invite accept                   초대 링크로 비밀번호 설정
  reset-link create               비밀번호 재설정 링크      [--email --web]
  reset-link revoke               재설정 링크 철회          [--email]
  reset-link use                  재설정 링크로 비밀번호 설정
  account disable | enable        계정 비활성화·활성화      [--email]`;

export interface CommandIo {
  ask(question: string): Promise<string>;
  askSecret(question: string): Promise<string>;
  print(line: string): void;
  /** 표준 출력이 터미널인가. 링크를 파일이나 로그로 보내지 않는다. */
  interactive: boolean;
}

export interface Services {
  platform: PlatformService;
  invitations: InvitationService;
  passwords: PasswordService;
}

const OPTIONS = {
  email: { type: 'string' },
  admin: { type: 'string' },
  code: { type: 'string' },
  name: { type: 'string' },
  type: { type: 'string' },
  tenant: { type: 'string' },
  web: { type: 'string' },
  reissue: { type: 'boolean' },
} as const;

const RULES = {
  email: fields.email,
  code: { max: 64, pattern: /^[A-Za-z0-9][A-Za-z0-9_-]*$/ },
  name: fields.displayName,
} satisfies Record<string, StringRule>;

export function parseCommand(argv: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
    });
    return { command: positionals.join(' '), values };
  } catch {
    // parseArgs의 메시지는 입력 원문을 담는다(링크나 비밀번호를 붙였을 수 있다).
    throw new CliError('알 수 없는 선택 항목입니다. help를 보세요.');
  }
}

function check(field: keyof typeof RULES, value: string): string {
  return new BodyPipe({ [field]: RULES[field] }).transform({ [field]: value })[field]!;
}

export async function runCommand(
  argv: string[],
  io: CommandIo,
  services: Services,
  defaults: { web: string },
): Promise<void> {
  const { command, values } = parseCommand(argv);
  const { platform, invitations, passwords } = services;

  const value = async (
    option: 'email' | 'admin' | 'code' | 'name' | 'tenant',
    question: string,
  ) => {
    const given = values[option] ?? (await io.ask(question));
    const rule = option === 'admin' ? 'email' : option === 'tenant' ? 'code' : option;
    return check(rule, given);
  };
  const newPassword = async () => {
    const password = await io.askSecret('새 비밀번호(12자 이상): ');
    if (password !== (await io.askSecret('한 번 더: '))) {
      throw new CliError('두 입력이 다릅니다.');
    }
    return password.normalize('NFC');
  };
  const linkToken = async () => {
    const token = tokenFromLink(await io.askSecret('링크(붙여 넣기): '));
    if (!token) throw new CliError('링크 형식이 아닙니다.');
    return token;
  };
  /** 링크를 보여 줄 수 없으면 만들기 전에 멈춘다. */
  const webBase = () => {
    if (!io.interactive) throw new CliError('링크는 터미널에만 출력합니다.');
    const web = values.web ?? defaults.web;
    if (!/^https?:\/\/[^\s#?]+$/.test(web)) throw new CliError('--web은 http(s) 주소입니다.');
    return web.replace(/\/+$/, '');
  };
  const show = (web: string, link: { path: string; expiresAt: Date }) => {
    io.print('아래 링크는 지금 한 번만 보입니다. 저장하거나 기록에 남기지 마세요.');
    io.print(`${web}/${link.path}`);
    io.print(`만료: ${link.expiresAt.toISOString()}`);
  };

  switch (command) {
    case 'status': {
      const { platformAdmins, tenants } = await platform.status();
      io.print(`플랫폼 관리자 ${platformAdmins}명, 테넌트 ${tenants.length}개`);
      for (const t of tenants) io.print(`  ${t.code}  ${t.type}  ${t.status}`);
      return;
    }
    case 'admin create': {
      const email = await value('email', '플랫폼 관리자 이메일: ');
      await platform.createAdmin(email, await newPassword());
      io.print('플랫폼 관리자를 만들었습니다.');
      return;
    }
    case 'admin reset-password': {
      const email = await value('email', '플랫폼 관리자 이메일: ');
      await platform.resetAdminPassword(email, await newPassword());
      io.print('비밀번호를 바꿨습니다.');
      return;
    }
    case 'tenant create': {
      const admin = await value('admin', '플랫폼 관리자 이메일: ');
      const code = await value('code', '테넌트 코드(영문·숫자): ');
      const name = await value('name', '테넌트 이름: ');
      const type = values.type ?? 'NORMAL';
      if (type !== 'NORMAL' && type !== 'TEST') throw new CliError('--type은 NORMAL 또는 TEST');
      await platform.createTenant(admin, { code, name, type });
      io.print(`테넌트 ${code}를 만들었습니다.`);
      return;
    }
    case 'invite create': {
      const web = webBase();
      const admin = await value('admin', '플랫폼 관리자 이메일: ');
      const tenant = await value('tenant', '테넌트 코드: ');
      const email = await value('email', '초대할 이메일: ');
      show(web, await platform.inviteTenantAdmin(admin, tenant, email, values.reissue === true));
      return;
    }
    case 'invite revoke': {
      const admin = await value('admin', '플랫폼 관리자 이메일: ');
      const tenant = await value('tenant', '테넌트 코드: ');
      await platform.revokeInvitation(admin, tenant, await value('email', '초대한 이메일: '));
      io.print('초대를 취소했습니다.');
      return;
    }
    case 'invite accept': {
      const token = await linkToken();
      const info = await invitations.inspect(token);
      io.print(`테넌트: ${info.tenantName} / 이메일: ${info.email}`);
      if (info.accountExists) {
        const password = await io.askSecret('이 계정의 기존 비밀번호: ');
        await invitations.accept({ token, password: password.normalize('NFC') });
      } else {
        const displayName = check('name', await io.ask('표시 이름: '));
        await invitations.accept({ token, displayName, password: await newPassword() });
      }
      io.print('초대를 수락했습니다.');
      return;
    }
    case 'reset-link create': {
      const web = webBase();
      show(web, await passwords.issueByOperator(await value('email', '계정 이메일: ')));
      return;
    }
    case 'reset-link revoke': {
      await passwords.revokeByOperator(await value('email', '계정 이메일: '));
      io.print('재설정 링크를 철회했습니다.');
      return;
    }
    case 'reset-link use': {
      const token = await linkToken();
      await passwords.complete(token, await newPassword());
      io.print('비밀번호를 바꿨습니다. 기존 세션은 모두 폐기했습니다.');
      return;
    }
    case 'account disable':
    case 'account enable': {
      const status = command === 'account disable' ? 'DISABLED' : 'ACTIVE';
      await passwords.setAccountStatus(await value('email', '계정 이메일: '), status);
      io.print(status === 'ACTIVE' ? '계정을 활성화했습니다.' : '계정을 비활성화했습니다.');
      return;
    }
    default:
      throw new CliError(USAGE);
  }
}
