// 임시 진단(U9). 앞단 프록시의 전달 구조를 관찰한 뒤 제거한다. 절차는 docs/architecture/09-operations.md.
// 기록에는 주소, 헤더 값, URL, 실행 ID를 넣지 않는다. 분류와 태그는 관찰용이며 신뢰 설정에 쓰지 않는다.
import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { BlockList, isIPv4, isIPv6 } from 'node:net';

const PATH = '/api/v1/proxy-check';
/** 확인 요청이 X-Forwarded-For에 넣는 표시값(문서용 대역). scripts/proxy-probe.mjs와 같다. */
const MARKER = '203.0.113.7';
/** 확인 요청이 클라이언트 IP 헤더에 위조해 넣는 값(문서용 대역). scripts/proxy-probe.mjs와 같다. */
const PROBE = '198.51.100.9';

const MAX_LINES = 50;
const MAX_URL = 512;
const MAX_XFF = 2048;
const MAX_ENTRIES = 10;
const MAX_ADDRESS = 64;

const CLIENT_HEADERS = ['cf-connecting-ip', 'true-client-ip', 'x-real-ip'] as const;

function ranges(...cidrs: string[]): BlockList {
  const list = new BlockList();
  for (const cidr of cidrs) {
    const [address = '', prefix] = cidr.split('/');
    list.addSubnet(address, Number(prefix), address.includes(':') ? 'ipv6' : 'ipv4');
  }
  return list;
}

const KINDS: [string, BlockList][] = [
  ['loopback', ranges('127.0.0.0/8', '::1/128')],
  ['linklocal', ranges('169.254.0.0/16', 'fe80::/10')],
  ['private', ranges('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7')],
  ['cgnat', ranges('100.64.0.0/10')],
  // https://www.cloudflare.com/ips/ (2026-12-31 확인). 분류에만 쓴다.
  [
    'cloudflare',
    ranges(
      '173.245.48.0/20',
      '103.21.244.0/22',
      '103.22.200.0/22',
      '103.31.4.0/22',
      '141.101.64.0/18',
      '108.162.192.0/18',
      '190.93.240.0/20',
      '188.114.96.0/20',
      '197.234.240.0/22',
      '198.41.128.0/17',
      '162.158.0.0/15',
      '104.16.0.0/13',
      '104.24.0.0/14',
      '172.64.0.0/13',
      '131.0.72.0/22',
      '2400:cb00::/32',
      '2606:4700::/32',
      '2803:f800::/32',
      '2405:b500::/32',
      '2405:8100::/32',
      '2a06:98c0::/29',
      '2c0f:f248::/32',
    ),
  ],
];

interface Address {
  family: 4 | 6;
  value: string;
}

/** 표기를 하나로 맞춘다. 주소가 아니면(포트가 붙은 값 포함) null. */
function parseAddress(raw: string): Address | null {
  const text = raw.trim();
  if (text.length > MAX_ADDRESS) return null;
  if (isIPv4(text)) return { family: 4, value: text };
  const bare = text.split('%', 1)[0] ?? '';
  if (!isIPv6(bare)) return null;
  const value = new URL(`http://[${bare}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(value);
  if (!mapped) return { family: 6, value };
  const [high, low] = [mapped[1], mapped[2]].map((group) => Number.parseInt(group ?? '', 16));
  return {
    family: 4,
    value: [high! >> 8, high! & 0xff, low! >> 8, low! & 0xff].join('.'),
  };
}

function kindOf({ family, value }: Address): string {
  if (value === MARKER) return 'marker';
  if (value === PROBE) return 'probe';
  const type = family === 4 ? 'ipv4' : 'ipv6';
  return KINDS.find(([, list]) => list.check(value, type))?.[0] ?? 'public';
}

/** 오른쪽(가장 가까운 프록시가 붙인 값)부터 최대 10개. */
function forwardedEntries(header: string): { entries: string[]; truncated: boolean } {
  const tooLong = header.length > MAX_XFF;
  const parts = (tooLong ? header.slice(-MAX_XFF) : header).split(',');
  // 잘린 첫 조각은 버린다.
  if (tooLong) parts.shift();
  return {
    entries: parts.reverse().slice(0, MAX_ENTRIES),
    truncated: tooLong || parts.length > MAX_ENTRIES,
  };
}

/** 지정한 확인 요청이면 A·B 구분을, 아니면 null을 돌려준다. */
function matchRequest(request: IncomingMessage, runId: string): { net: 'A' | 'B' | null } | null {
  const url = request.url ?? '';
  if (request.method !== 'GET' || url.length > MAX_URL) return null;
  const at = url.indexOf('?');
  if (url.slice(0, at) !== PATH || at < 0) return null;
  const query = new URLSearchParams(url.slice(at + 1));
  if (query.get('diag') !== runId) return null;
  const net = query.get('net');
  return { net: net === 'A' || net === 'B' ? net : null };
}

/**
 * 확인 요청마다 분류 한 줄을 남긴다. 태그 키와 프로세스 표시는 호출할 때마다 새로 만들므로
 * 서로 다른 프로세스의 태그는 비교할 수 없다. 오류는 삼켜 요청 처리에 영향을 주지 않는다.
 */
export function createProxyDiagnostics(runId: string, write: (line: string) => void) {
  const key = randomBytes(32);
  const processId = randomBytes(4).toString('hex');
  let lines = 0;

  const describe = (raw: string) => {
    const address = parseAddress(raw);
    if (!address) return { kind: 'invalid' };
    const tag = createHmac('sha256', key).update(address.value).digest('hex').slice(0, 16);
    return { kind: kindOf(address), family: address.family, tag };
  };

  return (request: IncomingMessage): void => {
    try {
      if (lines >= MAX_LINES) return;
      const match = matchRequest(request, runId);
      if (!match) return;
      lines += 1;

      const header = request.headers['x-forwarded-for'];
      const { entries, truncated } = header
        ? forwardedEntries(String(header))
        : { entries: [], truncated: false };
      const addresses = entries.map((entry) => parseAddress(entry)?.value);
      const markerAt = addresses.indexOf(MARKER);

      const headers = Object.fromEntries(
        CLIENT_HEADERS.map((name) => {
          const value = request.headers[name];
          if (value === undefined) return [name, { present: false }];
          const address = parseAddress(String(value));
          return [
            name,
            {
              present: true,
              ...describe(String(value)),
              matches: addresses.flatMap((entry, index) =>
                address && entry === address.value ? [index + 1] : [],
              ),
            },
          ];
        }),
      );

      write(
        JSON.stringify({
          diag: 'proxy',
          process: processId,
          line: lines,
          net: match.net,
          socket: describe(request.socket.remoteAddress ?? ''),
          // 위치는 오른쪽부터 1이다.
          forwardedFor: entries.map((entry, index) => ({
            position: index + 1,
            ...describe(entry),
          })),
          truncated,
          marker: markerAt < 0 ? null : markerAt + 1,
          headers,
          forwarded: request.headers.forwarded !== undefined,
        }),
      );
    } catch {
      // 진단 실패는 요청에 영향을 주지 않는다. 오류 내용에는 입력이 담길 수 있어 기록하지 않는다.
    }
  };
}
