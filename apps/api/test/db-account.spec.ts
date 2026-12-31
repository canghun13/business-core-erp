import { describe, expect, it } from '@jest/globals';
import { assertDevAccount } from './db-account.js';

const url = (user: string) => `mysql://${user}:secret-value@db.example:4000/test`;

describe('assertDevAccount', () => {
  it.each(['erp_dev', 'abc123.erp_dev'])('%s는 허용한다', (user) => {
    expect(() => assertDevAccount(url(user))).not.toThrow();
  });

  it.each([
    url('root'),
    url('abc123.root'),
    url('abc123.erp_app'),
    url('abc123.erp_migrate'),
    url('erp_dev.root'),
    'not a url secret-value',
  ])('다른 계정은 접속 정보 없이 거부한다', (value) => {
    let message = '';
    try {
      assertDevAccount(value);
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('erp_dev');
    expect(message).not.toMatch(/secret-value|db\.example|abc123/);
  });
});
