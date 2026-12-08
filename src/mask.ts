import { detect, type DetectOptions, type Kind, type Match } from './detect';

/**
 * A vault maps placeholders like [EMAIL_1] to the original values. The same value always gets
 * the same placeholder, so an AI can still tell "the same person" apart from "a different one".
 */
export class Vault {
  private byValue = new Map<string, string>();
  private byToken = new Map<string, string>();
  private counters = new Map<Kind, number>();

  tokenFor(kind: Kind, value: string): string {
    const key = `${kind}\u0000${normalize(kind, value)}`;
    const existing = this.byValue.get(key);
    if (existing) return existing;
    const n = (this.counters.get(kind) ?? 0) + 1;
    this.counters.set(kind, n);
    const token = `[${kind}_${n}]`;
    this.byValue.set(key, token);
    this.byToken.set(token, value);
    return token;
  }

  get size(): number {
    return this.byToken.size;
  }

  entries(): [token: string, value: string][] {
    return [...this.byToken];
  }

  /**
   * Rebuild a vault from saved entries (for example after a page reload). Counters continue
   * after the highest number seen per kind, so new values never reuse an old placeholder.
   */
  static fromEntries(entries: Iterable<readonly [string, string]>): Vault {
    const v = new Vault();
    for (const [token, value] of entries) {
      const m = /^\[([A-Z_]+?)_(\d+)\]$/.exec(token);
      if (!m || typeof value !== 'string') continue;
      const kind = m[1] as Kind;
      const n = Number(m[2]);
      v.byToken.set(token, value);
      v.byValue.set(`${kind}\u0000${normalize(kind, value)}`, token);
      v.counters.set(kind, Math.max(v.counters.get(kind) ?? 0, n));
    }
    return v;
  }

  clear(): void {
    this.byValue.clear();
    this.byToken.clear();
    // Never recycle token IDs in this tab, even after explicit clearing.
  }

  /** Put the original values back. Tolerates the brackets being dropped or escaped by the AI. */
  restore(text: string): { text: string; restored: number } {
    let restored = 0;
    const out = text.replace(/\\?\[?\b([A-Z_]+?)_(\d+)\b\\?\]?/g, (whole, kind: string, n: string) => {
      const value = this.byToken.get(`[${kind}_${n}]`);
      if (value === undefined) return whole;
      restored++;
      return value;
    });
    return { text: out, restored };
  }
}

function normalize(kind: Kind, value: string): string {
  if (kind === 'EMAIL' || kind === 'CUSTOM') return value.toLowerCase();
  if (kind === 'PHONE' || kind === 'CARD' || kind === 'AADHAAR' || kind === 'IBAN') {
    return value.replace(/[^\dA-Za-z+]/g, '').toUpperCase();
  }
  return value;
}

export interface MaskResult {
  text: string;
  matches: (Match & { token: string })[];
}

export function mask(text: string, vault: Vault, opts?: DetectOptions): MaskResult {
  const matches = detect(text, opts).map((m) => ({ ...m, token: vault.tokenFor(m.kind, m.value) }));
  let out = '';
  let last = 0;
  for (const m of matches) {
    out += text.slice(last, m.start) + m.token;
    last = m.end;
  }
  return { text: out + text.slice(last), matches };
}
