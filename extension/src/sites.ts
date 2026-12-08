/** Site list handling. Pure functions, no chrome.* APIs, so they can be unit tested. */

/** Sites Veil works on out of the box. They are also the manifest's host_permissions. */
export const DEFAULT_SITES = ['chatgpt.com', 'claude.ai', 'gemini.google.com'] as const;

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Turn what a user typed ("https://Chat.Example.com/c/123", "*.example.com", "example.com:443")
 * into a bare lowercase hostname, or null if it is not a usable public hostname.
 */
export function normalizeSite(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  s = s.replace(/^\*\./, '');
  s = s.split(/[/?#]/)[0];
  s = s.replace(/^[^@]*@/, '');
  s = s.replace(/:\d+$/, '');
  s = s.replace(/\.$/, '');
  return HOST_RE.test(s) ? s : null;
}

/** True if `hostname` is `site` or a subdomain of it. */
export function hostMatches(hostname: string, site: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  const s = site.toLowerCase();
  return h === s || h.endsWith(`.${s}`);
}

/** The first site in the list that covers `hostname`, or null. */
export function matchSite(hostname: string, sites: readonly string[]): string | null {
  return sites.find((s) => hostMatches(hostname, s)) ?? null;
}

/** Match pattern for chrome.permissions / content scripts: the site and its subdomains. */
export function originPatterns(site: string): string[] {
  return [`https://${site}/*`, `https://*.${site}/*`];
}

/** Default sites plus the user's own, normalised and without duplicates. */
export function allSites(userSites: readonly string[]): string[] {
  const out: string[] = [...DEFAULT_SITES];
  for (const raw of userSites) {
    const s = normalizeSite(raw);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

export function isDefaultSite(site: string): boolean {
  return (DEFAULT_SITES as readonly string[]).includes(site);
}
