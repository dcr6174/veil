import { KIND_LABELS, type Kind } from './detect';
import { mask, Vault } from './mask';

const SAMPLE = `Hi team, quick summary for the AI to tidy up:

Client: Meera Iyer (meera.iyer@northwind-example.com, +91 98765 43210)
She paid with card 4111 1111 1111 1111 and wants a refund to IBAN GB82 WEST 1234 5698 7654 32.
Staging server 10.24.8.17 keeps failing; the deploy key is sk-proj-Zq8rT2vXb7LmN4pQ9sW1yK3eH6.
Callback: https://api.example.com/hook?user=42&token=f9a8b7c6d5e4

Ask Meera if Project Kestrel can slip a week. Meera prefers email.`;

const KINDS = (Object.keys(KIND_LABELS) as Kind[]).filter((k) => k !== 'CUSTOM');
const STORE = 'veil:settings:v1';

interface Settings {
  enabled: Partial<Record<Kind, boolean>>;
  custom: string;
}

function load(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (s && typeof s === 'object') return { enabled: s.enabled ?? {}, custom: String(s.custom ?? '') };
  } catch {
    /* storage may be blocked; defaults are fine */
  }
  return { enabled: {}, custom: 'Meera Iyer, Meera, Project Kestrel' };
}
function save(s: Settings) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const src = $<HTMLTextAreaElement>('src');
const out = $('out');
const count = $('count');
const kindsEl = $('kinds');
const custom = $<HTMLInputElement>('custom');
const vaultEl = $('vault');
const reply = $<HTMLTextAreaElement>('reply');
const restoredEl = $('restored');
const status = $('status');

const settings = load();
const vault = new Vault();
let masked = '';
let restoredText = '';

kindsEl.innerHTML = KINDS.map(
  (k) =>
    `<label class="chip"><input type="checkbox" data-kind="${k}" ${settings.enabled[k] === false ? '' : 'checked'}>${esc(KIND_LABELS[k])}</label>`,
).join('');
custom.value = settings.custom;

function renderKindsCount() {
  const on = KINDS.filter((k) => settings.enabled[k] !== false).length;
  $('kinds-count').textContent = `${on} of ${KINDS.length} on`;
}
renderKindsCount();
src.value = SAMPLE;

function render() {
  const terms = custom.value.split(',').map((t) => t.trim()).filter(Boolean);
  const r = mask(src.value, vault, { enabled: settings.enabled, custom: terms });
  masked = r.text;

  let html = '';
  let last = 0;
  // Rebuild from the source so each placeholder can be highlighted without re-parsing.
  for (const m of r.matches) {
    html += esc(src.value.slice(last, m.start)) + `<mark title="${esc(KIND_LABELS[m.kind])}">${esc(m.token)}</mark>`;
    last = m.end;
  }
  html += esc(src.value.slice(last));
  out.innerHTML = html || '<span class="placeholder">The masked version appears here as you type.</span>';
  count.textContent = r.matches.length ? `${r.matches.length} masked` : '';

  const rows = vault.entries();
  vaultEl.innerHTML = rows.length
    ? `<table class="vault"><thead><tr><th>Placeholder</th><th>Original</th></tr></thead><tbody>${rows
        .map(([t, v]) => `<tr><td>${esc(t)}</td><td>${esc(v)}</td></tr>`)
        .join('')}</tbody></table>`
    : '<p class="empty">Nothing masked yet.</p>';
  $('vault-count').textContent = rows.length ? `${rows.length} ${rows.length === 1 ? 'value' : 'values'}` : '';
  renderRestore();
}

function renderRestore() {
  if (!reply.value.trim()) {
    restoredText = '';
    restoredEl.innerHTML = '<span class="placeholder">The reply with your real values appears here.</span>';
    return;
  }
  const r = vault.restore(reply.value);
  restoredText = r.text;
  restoredEl.textContent = r.text;
}

async function copy(text: string, label: string) {
  if (!text) {
    status.textContent = 'Nothing to copy yet.';
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = `${label} copied.`;
  } catch {
    status.textContent = 'Copy was blocked here. Select the text and copy it by hand.';
  }
  setTimeout(() => (status.textContent = ''), 2600);
}

let t = 0;
const schedule = () => {
  clearTimeout(t);
  t = window.setTimeout(render, 80);
};
src.addEventListener('input', () => {
  $('sample-note').hidden = true;
  schedule();
});
custom.addEventListener('input', () => {
  settings.custom = custom.value;
  save(settings);
  schedule();
});
kindsEl.addEventListener('change', (e) => {
  const box = e.target as HTMLInputElement;
  settings.enabled[box.dataset.kind as Kind] = box.checked;
  save(settings);
  renderKindsCount();
  render();
});
reply.addEventListener('input', renderRestore);
$('copy').addEventListener('click', () => {
  clearTimeout(t);
  render(); // Flush a pending edit before copying its tokens.
  void copy(masked, 'Masked text');
});
$('copy-restored').addEventListener('click', () => copy(restoredText, 'Restored reply'));
$('clear').addEventListener('click', () => {
  clearTimeout(t);
  vault.clear();
  src.value = '';
  reply.value = '';
  $('sample-note').hidden = true;
  render();
  src.focus();
});

reply.value = 'Draft to [CUSTOM_2]: we have refunded card [CARD_1] to [IBAN_1]. I will call you on [PHONE_1]. Please rotate [SECRET_1] today.';
render();
