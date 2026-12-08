import { describe, expect, it } from 'vitest';
import { Vault } from '../src/mask';
import { allSites, hostMatches, matchSite, normalizeSite, originPatterns } from '../extension/src/sites';
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  parseCustomWords,
  setSiteEnabled,
  type Settings,
} from '../extension/src/settings';
import { restoreToastText, shouldMask, siteActive, summarize, toastText, undoInText } from '../extension/src/paste';

const settings = (s: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...s });

describe('site matching', () => {
  it('normalises what users type into a bare hostname', () => {
    expect(normalizeSite('https://Chat.Example.com/c/123?x=1')).toBe('chat.example.com');
    expect(normalizeSite('*.example.org')).toBe('example.org');
    expect(normalizeSite('example.com:8443/')).toBe('example.com');
    expect(normalizeSite('  claude.ai. ')).toBe('claude.ai');
  });

  it('rejects things that are not public hostnames', () => {
    for (const bad of ['', 'localhost', '10.0.0.1', 'not a host', 'http://', '-bad-.com', 'example']) {
      expect(normalizeSite(bad)).toBeNull();
    }
  });

  it('matches a site and its subdomains only', () => {
    expect(hostMatches('chatgpt.com', 'chatgpt.com')).toBe(true);
    expect(hostMatches('www.chatgpt.com', 'chatgpt.com')).toBe(true);
    expect(hostMatches('evilchatgpt.com', 'chatgpt.com')).toBe(false);
    expect(hostMatches('chatgpt.com.evil.io', 'chatgpt.com')).toBe(false);
    expect(matchSite('gemini.google.com', allSites([]))).toBe('gemini.google.com');
    expect(matchSite('mail.google.com', allSites([]))).toBeNull();
  });

  it('merges user sites with the defaults without duplicates', () => {
    expect(allSites(['https://chat.mistral.ai/', 'claude.ai', 'junk value'])).toEqual([
      'chatgpt.com',
      'claude.ai',
      'gemini.google.com',
      'chat.mistral.ai',
    ]);
    expect(originPatterns('chat.mistral.ai')).toEqual(['https://chat.mistral.ai/*', 'https://*.chat.mistral.ai/*']);
  });
});

describe('settings', () => {
  it('survives garbage from storage', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ kinds: { EMAIL: false, NOPE: true, PHONE: 'x' }, custom: [' Meera ', 'a', 3] })).toEqual({
      kinds: { EMAIL: false },
      custom: ['Meera'],
      sites: [],
      disabledSites: [],
    });
  });

  it('keeps only user-added sites in the sites list', () => {
    expect(normalizeSettings({ sites: ['claude.ai', 'Chat.Mistral.ai', 'chat.mistral.ai'] }).sites).toEqual([
      'chat.mistral.ai',
    ]);
  });

  it('parses custom words and toggles sites', () => {
    expect(parseCustomWords('Meera Iyer, Kestrel\nKestrel\n x ')).toEqual(['Meera Iyer', 'Kestrel']);
    const off = setSiteEnabled(settings(), 'claude.ai', false);
    expect(off.disabledSites).toEqual(['claude.ai']);
    expect(setSiteEnabled(off, 'claude.ai', true).disabledSites).toEqual([]);
  });
});

describe('paste decision', () => {
  it('masks sensitive pastes and records placeholders in the vault', () => {
    const vault = new Vault();
    const d = shouldMask('Mail meera@example.com or call +91 98765 43210', settings(), vault);
    expect(d.action).toBe('mask');
    if (d.action !== 'mask') return;
    expect(d.result.text).toBe('Mail [EMAIL_1] or call [PHONE_1]');
    expect(vault.size).toBe(2);
  });

  it('passes clean or empty text through and leaves the vault alone', () => {
    const vault = new Vault();
    expect(shouldMask('Summarise this paragraph about rivers.', settings(), vault)).toEqual({
      action: 'pass',
      reason: 'clean',
    });
    expect(shouldMask('   \n', settings(), vault)).toEqual({ action: 'pass', reason: 'empty' });
    expect(vault.size).toBe(0);
  });

  it('respects disabled kinds and custom words', () => {
    const vault = new Vault();
    expect(shouldMask('meera@example.com', settings({ kinds: { EMAIL: false } }), vault).action).toBe('pass');
    const d = shouldMask('Ask Meera about Kestrel', settings({ custom: ['Meera', 'Kestrel'] }), vault);
    expect(d.action === 'mask' && d.result.text).toBe('Ask [CUSTOM_1] about [CUSTOM_2]');
  });

  it('reuses placeholders across pastes in the same tab', () => {
    const vault = new Vault();
    shouldMask('a@example.com', settings(), vault);
    const d = shouldMask('again A@EXAMPLE.COM and b@example.com', settings(), vault);
    expect(d.action === 'mask' && d.result.text).toBe('again [EMAIL_1] and [EMAIL_2]');
  });

  it('is active only on listed sites that are not switched off', () => {
    const sites = allSites([]);
    expect(siteActive('claude.ai', sites, settings())).toBe(true);
    expect(siteActive('example.com', sites, settings())).toBe(false);
    expect(siteActive('claude.ai', sites, settings({ disabledSites: ['claude.ai'] }))).toBe(false);
  });
});

describe('toast text and undo', () => {
  it('formats counts', () => {
    expect(toastText(1)).toBe('Veil masked 1 item');
    expect(toastText(3)).toBe('Veil masked 3 items');
    expect(summarize(['EMAIL', 'EMAIL', 'PHONE'])).toBe('2 × Email addresses, 1 × Phone numbers');
    expect(restoreToastText(0)).toBe('No Veil placeholders found');
    expect(restoreToastText(2)).toBe('Veil restored 2 placeholders · copied');
  });

  it('undoes a masked insert in a text field', () => {
    const before = 'Hi ';
    const masked = 'mail [EMAIL_1]';
    const value = `${before}${masked} thanks`;
    expect(undoInText(value, masked, 'mail a@b.co', before.length)).toEqual({
      value: 'Hi mail a@b.co thanks',
      caret: 'Hi mail a@b.co'.length,
      at: 3,
    });
    // Text moved: falls back to the last occurrence
    expect(undoInText(`xx${value}`, masked, 'mail a@b.co', before.length)?.value).toBe('xxHi mail a@b.co thanks');
    // User edited it away: nothing to undo
    expect(undoInText('Hi there', masked, 'mail a@b.co', 3)).toBeNull();
  });
});

describe('vault persistence', () => {
  it('round-trips through entries and keeps counting after the highest number', () => {
    const v = new Vault();
    v.tokenFor('EMAIL', 'a@example.com');
    v.tokenFor('EMAIL', 'b@example.com');
    v.tokenFor('PHONE', '+91 98765 43210');
    const copy = Vault.fromEntries(JSON.parse(JSON.stringify(v.entries())));
    expect(copy.entries()).toEqual(v.entries());
    expect(copy.tokenFor('EMAIL', 'A@EXAMPLE.COM')).toBe('[EMAIL_1]');
    expect(copy.tokenFor('EMAIL', 'c@example.com')).toBe('[EMAIL_3]');
    expect(copy.tokenFor('PHONE', '+919876543210')).toBe('[PHONE_1]');
    expect(copy.restore('Hi EMAIL_2').text).toBe('Hi b@example.com');
  });

  it('ignores malformed entries', () => {
    const v = Vault.fromEntries([['nope', 'x'], ['[EMAIL_1]', 'a@example.com']] as [string, string][]);
    expect(v.size).toBe(1);
  });
});
