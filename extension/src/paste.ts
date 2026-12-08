/** The paste decision and the user-facing strings. Pure: no DOM, no chrome.* APIs. */
import { mask, type MaskResult, type Vault } from '../../src/mask';
import { KIND_LABELS, type Kind } from '../../src/detect';
import { matchSite } from './sites';
import { toDetectOptions, type Settings } from './settings';

export type PasteDecision =
  | { action: 'pass'; reason: 'site-off' | 'empty' | 'clean' }
  | { action: 'mask'; result: MaskResult };

/** Is Veil switched on for this hostname, given the full site list and the user's settings? */
export function siteActive(hostname: string, sites: readonly string[], settings: Settings): boolean {
  const site = matchSite(hostname, sites);
  return !!site && !settings.disabledSites.includes(site);
}

/**
 * Decide what to do with pasted text. Placeholders are only added to `vault` when the text is
 * actually masked, so a clean paste leaves the vault untouched.
 */
export function shouldMask(text: string, settings: Settings, vault: Vault): PasteDecision {
  if (!text.trim()) return { action: 'pass', reason: 'empty' };
  const opts = toDetectOptions(settings);
  // mask() only assigns tokens to matches, so a clean paste leaves the vault untouched.
  const result = mask(text, vault, opts);
  if (!result.matches.length) return { action: 'pass', reason: 'clean' };
  return { action: 'mask', result };
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Veil masked 3 items" */
export function toastText(count: number): string {
  return `Veil masked ${plural(count, 'item')}`;
}

/** "2 emails, 1 phone number" style summary for the toast tooltip. */
export function summarize(kinds: Kind[]): string {
  const counts = new Map<Kind, number>();
  for (const k of kinds) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n} × ${KIND_LABELS[k]}`).join(', ');
}

export function restoreToastText(restored: number): string {
  return restored ? `Veil restored ${plural(restored, 'placeholder')} · copied` : 'No Veil placeholders found';
}

/**
 * Undo for plain text fields: put `original` back where `masked` was inserted. Uses the insert
 * position if the text is still there, otherwise the last occurrence. Returns null if the masked
 * text is gone (the user edited it), so the caller can leave the field alone.
 */
export function undoInText(
  value: string,
  masked: string,
  original: string,
  start: number,
): { value: string; caret: number; at: number } | null {
  const at = value.slice(start, start + masked.length) === masked ? start : value.lastIndexOf(masked);
  if (at < 0 || !masked) return null;
  return { value: value.slice(0, at) + original + value.slice(at + masked.length), caret: at + original.length, at };
}
