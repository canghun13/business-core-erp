import { describe, expect, it } from '@jest/globals';
import { buildCsp } from './csp';

const directive = (policy: string, name: string) =>
  policy.split('; ').find((entry) => entry.startsWith(`${name} `));

describe('buildCsp', () => {
  it.each([
    [undefined, "connect-src 'self' http://localhost:3000"],
    ['', "connect-src 'self'"],
    ['/api', "connect-src 'self'"],
    ['https://api.example.com/base/', "connect-src 'self' https://api.example.com"],
  ])('API 주소 %j의 origin만 연결을 허용한다', (api, expected) => {
    expect(directive(buildCsp(api), 'connect-src')).toBe(expected);
  });

  it('인라인 허용은 style-src뿐이고 와일드카드와 eval을 허용하지 않는다', () => {
    const policy = buildCsp('https://api.example.com');
    expect(directive(policy, 'script-src')).toBe("script-src 'self'");
    expect(policy).not.toMatch(/\*|unsafe-eval|frame-ancestors/);
    expect(policy.match(/'unsafe-inline'/g)).toHaveLength(1);
  });
});
