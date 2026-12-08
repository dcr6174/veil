/** Extension settings (stored in chrome.storage.sync). Pure: parsing and defaults only. */
import { KIND_LABELS, type DetectOptions, type Kind } from '../../src/detect';
import { normalizeSite, isDefaultSite } from './sites';

export const KINDS = Object.keys(KIND_LABELS) as Kind[];

export interface Settings {
  /** Kinds to mask. A kind missing from the map is on. */
  kinds: Partial<Record<Kind, boolean>>;
  /** Words or phrases to always mask, such as names, clients and codenames. */
  custom: string[];
  /** Sites the user added on top of the defaults (bare hostnames). */
  sites: string[];
  /** Sites (default or user-added) where the user switched Veil off from the popup. */
  disabledSites: string[];
}

export const DEFAULT_SETTINGS: Settings = { kinds: {}, custom: [], sites: [], disabledSites: [] };

export const SETTINGS_KEY = 'settings';

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** Accept anything read from storage and return a valid Settings object. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kinds: Partial<Record<Kind, boolean>> = {};
  if (r.kinds && typeof r.kinds === 'object') {
    for (const k of KINDS) {
      const v = (r.kinds as Record<string, unknown>)[k];
      if (typeof v === 'boolean') kinds[k] = v;
    }
  }
  const custom = [...new Set(strings(r.custom).map((t) => t.trim()).filter((t) => t.length >= 2))];
  const sites: string[] = [];
  for (const s of strings(r.sites)) {
    const n = normalizeSite(s);
    if (n && !isDefaultSite(n) && !sites.includes(n)) sites.push(n);
  }
  const disabledSites = [...new Set(strings(r.disabledSites).map(normalizeSite).filter((s): s is string => !!s))];
  return { kinds, custom, sites, disabledSites };
}

/** Split a comma- or newline-separated list of custom words. */
export function parseCustomWords(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map((t) => t.trim()).filter((t) => t.length >= 2))];
}

export function toDetectOptions(s: Settings): DetectOptions {
  return { enabled: s.kinds, custom: s.custom };
}

/** Return new settings with Veil switched on or off for one site. */
export function setSiteEnabled(s: Settings, site: string, on: boolean): Settings {
  const rest = s.disabledSites.filter((d) => d !== site);
  return { ...s, disabledSites: on ? rest : [...rest, site] };
}
