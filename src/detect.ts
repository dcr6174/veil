/** Pattern-based detection of personal and secret data. Pure functions, no DOM, no network. */

export type Kind =
  | 'EMAIL'
  | 'PHONE'
  | 'CARD'
  | 'IBAN'
  | 'IP'
  | 'AADHAAR'
  | 'PAN'
  | 'SSN'
  | 'SECRET'
  | 'URL_TOKEN'
  | 'CUSTOM';

export interface Match {
  kind: Kind;
  start: number;
  end: number;
  value: string;
}

export const KIND_LABELS: Record<Kind, string> = {
  EMAIL: 'Email addresses',
  PHONE: 'Phone numbers',
  CARD: 'Payment card numbers',
  IBAN: 'IBANs',
  IP: 'IP addresses',
  AADHAAR: 'Aadhaar numbers',
  PAN: 'PAN (India)',
  SSN: 'US Social Security numbers',
  SECRET: 'API keys and tokens',
  URL_TOKEN: 'Secrets in URLs',
  CUSTOM: 'Your own words',
};

/** Higher wins when two matches overlap. Specific, validated kinds beat loose ones. */
const PRIORITY: Record<Kind, number> = {
  CUSTOM: 100,
  SECRET: 90,
  URL_TOKEN: 85,
  EMAIL: 80,
  IBAN: 70,
  CARD: 65,
  AADHAAR: 60,
  PAN: 55,
  SSN: 50,
  IP: 40,
  PHONE: 10,
};

export function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

export function ibanValid(raw: string): boolean {
  const iban = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of v) rem = (rem * 10 + (c.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

// Verhoeff checksum, used by Aadhaar.
const VD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
export function verhoeff(digits: string): boolean {
  let c = 0;
  const rev = digits.split('').reverse();
  for (let i = 0; i < rev.length; i++) c = VD[c][VP[i % 8][Number(rev[i])]];
  return c === 0;
}

function ipv4Valid(s: string): boolean {
  return s.split('.').every((p) => p.length <= 3 && Number(p) <= 255 && !(p.length > 1 && p[0] === '0'));
}

interface Rule {
  kind: Kind;
  re: RegExp;
  /** Which capture group holds the sensitive value (default: whole match). */
  group?: number;
  valid?: (value: string) => boolean;
}

const RULES: Rule[] = [
  { kind: 'EMAIL', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  {
    kind: 'SECRET',
    re: /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g,
  },
  {
    kind: 'SECRET',
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    kind: 'URL_TOKEN',
    re: /[?&](?:token|access_token|api_key|apikey|key|secret|password|sig|signature)=([^&\s#"'<>]{6,})/gi,
    group: 1,
  },
  {
    kind: 'IBAN',
    re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g,
    valid: ibanValid,
  },
  {
    kind: 'CARD',
    re: /\b(?:\d[ -]?){12,18}\d\b/g,
    valid: (v) => {
      const d = v.replace(/\D/g, '');
      return d.length >= 13 && d.length <= 19 && luhn(d) && !/^(\d)\1+$/.test(d);
    },
  },
  {
    kind: 'AADHAAR',
    re: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g,
    valid: (v) => verhoeff(v.replace(/\D/g, '')),
  },
  { kind: 'PAN', re: /\b[A-Z]{3}[PCHABGJLFT][A-Z]\d{4}[A-Z]\b/g },
  {
    kind: 'SSN',
    re: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g,
  },
  {
    kind: 'IP',
    re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    valid: ipv4Valid,
  },
  {
    kind: 'IP',
    re: /\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4}\b/gi,
  },
  {
    kind: 'PHONE',
    // +91 98765 43210, (415) 555-0134, 020 7946 0958, 9876543210
    re: /(?<![\w+])(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)[ .-]?)?\d{2,5}(?:[ .-]?\d{2,5}){1,3}(?![\w])/g,
    valid: (v) => {
      const d = v.replace(/\D/g, '');
      if (d.length < 10 || d.length > 15) return false;
      // Avoid dates, years and plain counts: require phone-ish formatting or a full 10+ digit run.
      if (/^\d{4}[-./]\d{2}[-./]\d{2}$/.test(v.trim())) return false;
      return true;
    },
  },
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface DetectOptions {
  enabled?: Partial<Record<Kind, boolean>>;
  /** Extra words or phrases to always mask (names, client names, project codenames). */
  custom?: string[];
}

/** Find sensitive spans. Overlaps are resolved so the result is sorted and non-overlapping. */
export function detect(text: string, opts: DetectOptions = {}): Match[] {
  const on = (k: Kind) => opts.enabled?.[k] !== false;
  const found: Match[] = [];

  const terms = (opts.custom ?? []).map((t) => t.trim()).filter((t) => t.length >= 2);
  if (on('CUSTOM') && terms.length) {
    terms.sort((a, b) => b.length - a.length);
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
    for (const m of text.matchAll(re)) {
      found.push({ kind: 'CUSTOM', start: m.index!, end: m.index! + m[0].length, value: m[0] });
    }
  }

  for (const rule of RULES) {
    if (!on(rule.kind)) continue;
    for (const m of text.matchAll(rule.re)) {
      const g = rule.group ?? 0;
      const value = m[g];
      if (!value) continue;
      const start = m.index! + (g ? m[0].indexOf(value) : 0);
      const trimmed = value.replace(/[ .-]+$/, '');
      if (rule.valid && !rule.valid(trimmed)) continue;
      found.push({ kind: rule.kind, start, end: start + trimmed.length, value: trimmed });
    }
  }

  // A span that fully contains another wins (a name inside an email stays part of the email);
  // otherwise the higher-priority kind wins.
  const contains = (a: Match, b: Match) => a.start <= b.start && a.end >= b.end && a.end - a.start > b.end - b.start;
  found.sort(
    (a, b) => PRIORITY[b.kind] - PRIORITY[a.kind] || b.end - b.start - (a.end - a.start) || a.start - b.start,
  );
  const kept: Match[] = [];
  for (const m of found) {
    const clashes = kept.filter((k) => m.start < k.end && k.start < m.end);
    if (!clashes.length) kept.push(m);
    else if (clashes.every((k) => contains(m, k))) {
      for (const k of clashes) kept.splice(kept.indexOf(k), 1);
      kept.push(m);
    }
  }
  return kept.sort((a, b) => a.start - b.start);
}
