import { describe, expect, it } from 'vitest';
import { detect, ibanValid, luhn, verhoeff } from '../src/detect';
import { mask, Vault } from '../src/mask';

const kinds = (t: string, o?: Parameters<typeof detect>[1]) => detect(t, o).map((m) => [m.kind, m.value]);

describe('checksums', () => {
  it('luhn', () => {
    expect(luhn('4111111111111111')).toBe(true);
    expect(luhn('4111111111111112')).toBe(false);
  });
  it('iban', () => {
    expect(ibanValid('GB82 WEST 1234 5698 7654 32')).toBe(true);
    expect(ibanValid('GB82 WEST 1234 5698 7654 33')).toBe(false);
  });
  it('verhoeff', () => {
    expect(verhoeff('2363')).toBe(true);
    expect(verhoeff('2364')).toBe(false);
  });
});

describe('detect', () => {
  it('finds emails and keeps surrounding punctuation out', () => {
    expect(kinds('Mail priya.k+work@example.co.in, thanks.')).toEqual([['EMAIL', 'priya.k+work@example.co.in']]);
  });

  it('finds valid cards only', () => {
    expect(kinds('card 4111 1111 1111 1111 ok')).toEqual([['CARD', '4111 1111 1111 1111']]);
    expect(kinds('order 4111 1111 1111 1112 ok')).toEqual([]);
  });

  it('finds phone numbers in common formats', () => {
    expect(kinds('Call +91 98765 43210 now')).toEqual([['PHONE', '+91 98765 43210']]);
    expect(kinds('US (415) 555-0134.')).toEqual([['PHONE', '(415) 555-0134']]);
    expect(kinds('mobile 9876543210')).toEqual([['PHONE', '9876543210']]);
  });

  it('does not treat dates, years or short numbers as phones', () => {
    expect(kinds('Met on 2026-12-08 in 2025 with 42 people')).toEqual([]);
    expect(kinds('Invoice 12345 total 1,299.00')).toEqual([]);
  });

  it('finds IBAN, PAN, SSN and IPs', () => {
    expect(kinds('IBAN GB82 WEST 1234 5698 7654 32')).toEqual([['IBAN', 'GB82 WEST 1234 5698 7654 32']]);
    expect(kinds('PAN ABCPE1234F')).toEqual([['PAN', 'ABCPE1234F']]);
    expect(kinds('SSN 123-45-6789')).toEqual([['SSN', '123-45-6789']]);
    expect(kinds('host 192.168.1.20 and 999.1.1.1')).toEqual([['IP', '192.168.1.20']]);
  });

  it('finds API keys, JWTs and URL secrets', () => {
    const key = 'sk-ant-' + 'a'.repeat(30);
    expect(kinds(`export KEY=${key}`)).toEqual([['SECRET', key]]);
    expect(kinds('https://x.io/cb?code=1&token=abc123XYZ&x=2')).toEqual([['URL_TOKEN', 'abc123XYZ']]);
    expect(kinds('AWS AKIAIOSFODNN7EXAMPLE')).toEqual([['SECRET', 'AKIAIOSFODNN7EXAMPLE']]);
  });

  it('masks custom words on word boundaries, case-insensitively', () => {
    expect(kinds('Ask Ravi about Project Falcon; ravi agreed. Ravindra too.', { custom: ['Ravi', 'project falcon'] })).toEqual([
      ['CUSTOM', 'Ravi'],
      ['CUSTOM', 'Project Falcon'],
      ['CUSTOM', 'ravi'],
    ]);
  });

  it('keeps an email whole when a custom word appears inside it', () => {
    expect(kinds('Meera <meera.iyer@corp.com> and Meera', { custom: ['Meera'] })).toEqual([
      ['CUSTOM', 'Meera'],
      ['EMAIL', 'meera.iyer@corp.com'],
      ['CUSTOM', 'Meera'],
    ]);
  });

  it('respects disabled kinds', () => {
    expect(kinds('a@b.co 9876543210', { enabled: { PHONE: false } })).toEqual([['EMAIL', 'a@b.co']]);
  });

  it('never returns overlapping matches', () => {
    const ms = detect('4111111111111111 a@b.com 192.168.0.1 +1 415 555 0134');
    for (let i = 1; i < ms.length; i++) expect(ms[i].start).toBeGreaterThanOrEqual(ms[i - 1].end);
  });
});

describe('mask and restore', () => {
  it('round-trips and reuses placeholders for repeated values', () => {
    const v = new Vault();
    const src = 'Email anil@corp.com or ANIL@corp.com. Call 9876543210.';
    const r = mask(src, v);
    expect(r.text).toBe('Email [EMAIL_1] or [EMAIL_1]. Call [PHONE_1].');
    const back = v.restore('Reply to [EMAIL_1] and ring [PHONE_1].');
    expect(back.text).toBe('Reply to anil@corp.com and ring 9876543210.');
    expect(back.restored).toBe(2);
  });

  it('restores when the AI drops or escapes brackets, and leaves unknown tokens alone', () => {
    const v = new Vault();
    mask('x@y.io', v);
    expect(v.restore('EMAIL_1 and \\[EMAIL_1\\] and [EMAIL_9]').text).toBe('x@y.io and x@y.io and [EMAIL_9]');
  });

  it('numbers placeholders per kind', () => {
    const v = new Vault();
    expect(mask('a@b.co c@d.co 9876543210', v).text).toBe('[EMAIL_1] [EMAIL_2] [PHONE_1]');
  });
});


describe('editing and restoring earlier prompts', () => {
  it('keeps old placeholders bound to the same person after edits and later copies', () => {
    const vault = new Vault();
    const alice = mask('alice@example.com', vault);
    const bob = mask('bob@example.com', vault);
    expect(alice.text).not.toBe(bob.text);
    expect(vault.restore(alice.text).text).toBe('alice@example.com');
    expect(vault.restore(bob.text).text).toBe('bob@example.com');
  });
  it('forgets values on clear without recycling old tokens', () => {
    const vault = new Vault();
    const alice = mask('alice@example.com', vault).text;
    vault.clear();
    const bob = mask('bob@example.com', vault).text;
    expect(bob).not.toBe(alice);
    expect(vault.restore(alice).text).toBe(alice);
    expect(vault.restore(bob).text).toBe('bob@example.com');
  });
});

it('covers the full address when a custom phrase overlaps its beginning', () => {
  const vault = new Vault();
  const source = 'Ask Alex Doe@example.test now';
  const result = mask(source, vault, { custom: ['Alex Doe'] });
  expect(result.text).toBe('Ask [CUSTOM_1] now');
  expect(vault.restore(result.text).text).toBe(source);
});
