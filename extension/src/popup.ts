import { Vault } from '../../src/mask';
import { normalizeSettings, setSiteEnabled, SETTINGS_KEY, type Settings } from './settings';
import { allSites, matchSite } from './sites';
import { plural } from './paste';
import { vaultKey, type Message, type TabState, type VaultEntries } from './messages';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function main() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab?.id;
  let host = '';
  try {
    host = tab?.url ? new URL(tab.url).hostname : '';
  } catch {
    /* chrome:// and similar pages */
  }
  let settings: Settings = normalizeSettings((await chrome.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY]);
  const site = host ? matchSite(host, allSites(settings.sites)) : null;

  // Prefer the live vault in the page; fall back to the saved copy if the content script is absent.
  let entries: VaultEntries = [];
  let live = false;
  if (tabId !== undefined) {
    try {
      const state = (await chrome.tabs.sendMessage(tabId, { type: 'vault:get' } satisfies Message)) as TabState;
      if (state) {
        entries = state.entries;
        live = true;
      }
    } catch {
      const r = await chrome.storage.session.get(vaultKey(tabId));
      entries = (r[vaultKey(tabId)] as VaultEntries) ?? [];
    }
  }

  // Site toggle
  const siteEl = $('site');
  if (site) {
    const toggle = $<HTMLInputElement>('toggle');
    $('site-name').textContent = host;
    toggle.checked = !settings.disabledSites.includes(site);
    toggle.addEventListener('change', async () => {
      settings = setSiteEnabled(settings, site, toggle.checked);
      await chrome.storage.sync.set({ [SETTINGS_KEY]: settings });
    });
    $('site-on').hidden = false;
  } else {
    $('site-off-name').textContent = host || 'this page';
    $('site-off').hidden = false;
    $<HTMLButtonElement>('add-site').hidden = !host || !/^https:/.test(tab?.url ?? '');
    $('add-site').addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL(`options.html?add=${encodeURIComponent(host)}`) });
    });
  }
  siteEl.hidden = false;

  const renderKey = () => {
    $('count').textContent = entries.length
      ? `${plural(entries.length, 'value')} masked in this tab`
      : 'Nothing masked in this tab yet';
    const tbody = $('key');
    tbody.replaceChildren(
      ...entries.map(([token, value]) => {
        const tr = document.createElement('tr');
        const a = document.createElement('td');
        a.textContent = token;
        a.className = 'tok';
        const b = document.createElement('td');
        b.textContent = value;
        tr.append(a, b);
        return tr;
      }),
    );
    $('key-wrap').hidden = !entries.length;
    $<HTMLButtonElement>('clear').disabled = !entries.length;
  };
  renderKey();

  $('clear').addEventListener('click', async () => {
    if (tabId === undefined) return;
    if (live) await chrome.tabs.sendMessage(tabId, { type: 'vault:clear' } satisfies Message).catch(() => {});
    await chrome.storage.session.remove(vaultKey(tabId));
    entries = [];
    renderKey();
  });

  $('restore').addEventListener('click', async () => {
    const r = Vault.fromEntries(entries).restore($<HTMLTextAreaElement>('reply').value);
    const out = $<HTMLTextAreaElement>('restored');
    out.value = r.text;
    out.hidden = false;
    let copied = false;
    try {
      await navigator.clipboard.writeText(r.text);
      copied = true;
    } catch {
      /* clipboard blocked; the text is still shown */
    }
    $('restore-status').textContent = `${plural(r.restored, 'placeholder')} restored${copied ? ' · copied' : ''}`;
  });

  $('options').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });
}

void main();
