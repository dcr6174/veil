import { KIND_LABELS } from '../../src/detect';
import { KINDS, normalizeSettings, parseCustomWords, SETTINGS_KEY, type Settings } from './settings';
import { DEFAULT_SITES, normalizeSite, originPatterns } from './sites';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let settings: Settings;
let statusTimer: number | undefined;

async function save(next: Settings) {
  settings = normalizeSettings(next);
  await chrome.storage.sync.set({ [SETTINGS_KEY]: settings });
  const s = $('status');
  s.textContent = 'Saved';
  clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => (s.textContent = ''), 1500);
}

function renderKinds() {
  $('kinds').replaceChildren(
    ...KINDS.map((k) => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = settings.kinds[k] !== false;
      box.addEventListener('change', () => save({ ...settings, kinds: { ...settings.kinds, [k]: box.checked } }));
      label.append(box, ` ${KIND_LABELS[k]}`);
      return label;
    }),
  );
}

function siteRow(site: string, removable: boolean): HTMLLIElement {
  const li = document.createElement('li');
  const name = document.createElement('span');
  name.textContent = site;
  li.append(name);
  if (settings.disabledSites.includes(site)) {
    const off = document.createElement('em');
    off.textContent = 'Switched off in the popup';
    li.append(off);
  }
  if (removable) {
    const btn = document.createElement('button');
    btn.textContent = 'Remove';
    btn.className = 'sm';
    btn.addEventListener('click', async () => {
      await chrome.permissions.remove({ origins: originPatterns(site) }).catch(() => false);
      await save({ ...settings, sites: settings.sites.filter((s) => s !== site) });
      renderSites();
    });
    li.append(' ', btn);
  } else {
    const tag = document.createElement('small');
    tag.textContent = 'Built in';
    li.append(tag);
  }
  return li;
}

function renderSites() {
  $('sites').replaceChildren(
    ...DEFAULT_SITES.map((s) => siteRow(s, false)),
    ...settings.sites.map((s) => siteRow(s, true)),
  );
}

async function addSite(raw: string) {
  const msg = $('site-msg');
  const site = normalizeSite(raw);
  if (!site) {
    msg.textContent = 'Enter a hostname such as chat.example.com.';
    return;
  }
  if ((DEFAULT_SITES as readonly string[]).includes(site) || settings.sites.includes(site)) {
    msg.textContent = `${site} is already in the list.`;
    return;
  }
  // Chrome shows its own prompt; Veil only ever asks for the one site you typed.
  const granted = await chrome.permissions.request({ origins: originPatterns(site) });
  if (!granted) {
    msg.textContent = `Access to ${site} was not granted.`;
    return;
  }
  await save({ ...settings, sites: [...settings.sites, site] });
  msg.textContent = `Added ${site}. Reload any open ${site} tabs.`;
  $<HTMLInputElement>('site-input').value = '';
  renderSites();
}

async function main() {
  settings = normalizeSettings((await chrome.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY]);
  renderKinds();
  renderSites();

  const custom = $<HTMLTextAreaElement>('custom');
  custom.value = settings.custom.join('\n');
  custom.addEventListener('change', () => save({ ...settings, custom: parseCustomWords(custom.value) }));

  $('site-form').addEventListener('submit', (e) => {
    e.preventDefault();
    void addSite($<HTMLInputElement>('site-input').value);
  });
  const prefill = new URLSearchParams(location.search).get('add');
  if (prefill) $<HTMLInputElement>('site-input').value = prefill;
}

void main();
