/**
 * Content script: masks sensitive data on paste into chat prompt boxes and keeps this tab's vault.
 * Runs only on the listed sites. Makes no network requests.
 */
import { Vault } from '../../src/mask';
import { shouldMask, siteActive, summarize, toastText, restoreToastText, undoInText } from './paste';
import { DEFAULT_SETTINGS, normalizeSettings, SETTINGS_KEY, type Settings } from './settings';
import { allSites } from './sites';
import type { Message, TabState, VaultEntries } from './messages';

declare global {
  interface Window {
    __veilContent?: boolean;
  }
}

if (!window.__veilContent) {
  window.__veilContent = true;
  start();
}

function start() {
  let settings: Settings = DEFAULT_SETTINGS;
  let vault = new Vault();
  /** Set while Veil itself dispatches a paste event, so it does not mask its own insert. */
  let reinjecting = false;

  const active = () => siteActive(location.hostname, allSites(settings.sites), settings);

  // Never allocate tokens from an empty vault while the saved tab is still loading.
  // A live settings notification is newer than the initial read.
  let settingsLoaded = false;
  let vaultLoaded = false;
  let loadFailed = false;
  const applySettings = (raw: unknown) => {
    settings = normalizeSettings(raw);
    settingsLoaded = true;
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes[SETTINGS_KEY]) applySettings(changes[SETTINGS_KEY].newValue);
  });
  // Even on failure, finish both reads before honoring a clear request.
  const ready = Promise.allSettled([
    chrome.storage.sync.get(SETTINGS_KEY).then((r) => {
      if (!settingsLoaded) applySettings(r[SETTINGS_KEY]);
    }),
    send<VaultEntries>({ type: 'vault:load' }).then((entries) => {
      if (!Array.isArray(entries)) throw new Error('Vault unavailable');
      vault = Vault.fromEntries(entries);
      vaultLoaded = true;
    }),
  ]).then((reads) => { loadFailed = reads.some((r) => r.status === 'rejected'); });

  const persist = () => send({ type: 'vault:save', entries: vault.entries() });

  window.addEventListener(
    'paste',
    (e) => {
      if (reinjecting || !e.clipboardData || (settingsLoaded && !active())) return;
      const target = editableTarget(e.target);
      if (!target) return;
      const text = e.clipboardData.getData('text/plain');
      if (!text.trim()) return;
      if (!settingsLoaded || !vaultLoaded) {
        // Clipboard events are synchronous. Never replay the paste into a changed selection.
        e.preventDefault();
        e.stopImmediatePropagation();
        showToast(loadFailed ? 'Veil could not load. Reload this tab before pasting.' : 'Veil is starting. Paste again in a moment.');
        return;
      }
      const decision = shouldMask(text, settings, vault);
      if (decision.action === 'pass') return;

      e.preventDefault();
      e.stopImmediatePropagation();
      const { result } = decision;
      const inserted = insert(target, e.target as Node, result.text);
      if (inserted === null) {
        showToast('Veil could not insert masked text. Try the chat box.');
        return;
      }
      persist();

      showToast(toastText(result.matches.length), summarize(result.matches.map((m) => m.kind)), {
        label: 'Undo',
        run: () => undo(target, inserted, result.text, text, result.matches),
      });
    },
    true,
  );

  /** Insert text at the caret. Returns the start offset for plain text fields. */
  function insert(target: HTMLElement, origin: Node, text: string): number | null {
    if (target instanceof HTMLInputElement && target.type === 'email') {
      // Email inputs reject the selection APIs. Use the browser's current selection.
      if (document.activeElement !== target || !document.execCommand('insertText', false, text)) return null;
      return target.value.lastIndexOf(text);
    }
    if (isTextField(target)) {
      const start = target.selectionStart ?? target.value.length;
      target.setRangeText(text, start, target.selectionEnd ?? start, 'end');
      target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }));
      return start;
    }
    // Rich editors (ProseMirror, Quill, Lexical) handle a paste event themselves; hand them one with
    // the masked text so they keep their own formatting and undo history.
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    reinjecting = true;
    try {
      (origin.isConnected ? origin : target).dispatchEvent(ev);
    } finally {
      reinjecting = false;
    }
    if (!ev.defaultPrevented) document.execCommand('insertText', false, text);
    return -1;
  }

  async function undo(
    target: HTMLElement,
    start: number,
    masked: string,
    original: string,
    matches: { token: string; value: string }[],
  ) {
    if (isTextField(target)) {
      const r = undoInText(target.value, masked, original, start);
      if (!r) return;
      target.focus();
      if (target.type === 'email') target.value = r.value;
      else target.setRangeText(original, r.at, r.at + masked.length, 'end');
      target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
      return;
    }
    // Rich editor: replace each placeholder from this paste, last first, with its original value.
    target.focus();
    for (const m of [...matches].reverse()) {
      const range = lastOccurrence(target, m.token);
      if (!range) continue;
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      // Let the editor see the selection change before it receives the insert.
      await new Promise((r) => setTimeout(r, 0));
      insert(target, range.startContainer, m.value);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  chrome.runtime.onMessage.addListener((msg: Message, _sender, reply) => {
    if (msg.type !== 'vault:get' && msg.type !== 'vault:clear' && msg.type !== 'restore') return false;
    void ready.then(() => {
      if (msg.type === 'vault:get') {
        reply({ host: location.hostname, active: active(), entries: vault.entries() } satisfies TabState);
      } else if (msg.type === 'vault:clear') {
        vault.clear();
        persist();
        reply(true);
      } else if (msg.type === 'restore') {
        const selected = getSelection()?.toString() || msg.text;
        const r = vault.restore(selected);
        if (r.restored) copyText(r.text);
        showToast(restoreToastText(r.restored));
        reply(r);
      }
    });
    return true; // Keep the reply channel open until the initial read finishes.
  });
}

function send<T = unknown>(msg: Message): Promise<T | undefined> {
  try {
    return chrome.runtime.sendMessage(msg).catch(() => undefined) as Promise<T | undefined>;
  } catch {
    // The extension was reloaded or updated; this old content script can no longer reach it.
    return Promise.resolve(undefined);
  }
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', '']);

function isTextField(el: Element): el is HTMLTextAreaElement | HTMLInputElement {
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(el.type));
}

function editableTarget(t: EventTarget | null): HTMLElement | null {
  const el = t instanceof Element ? t : t instanceof Node ? t.parentElement : null;
  if (!el) return null;
  if (isTextField(el)) return el;
  if (el instanceof HTMLElement && el.isContentEditable) {
    let root: HTMLElement = el;
    while (root.parentElement?.isContentEditable) root = root.parentElement;
    return root;
  }
  return null;
}

function lastOccurrence(root: Node, needle: string): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let found: Range | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = n.textContent!.lastIndexOf(needle);
    if (i >= 0) {
      found = document.createRange();
      found.setStart(n, i);
      found.setEnd(n, i + needle.length);
    }
  }
  return found;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    /* fall back below: needs the clipboardWrite permission, not page focus */
  }
  const active = document.activeElement as HTMLElement | null;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
  document.documentElement.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
  active?.focus();
}

let toastHost: HTMLElement | null = null;
let toastTimer: number | undefined;

function showToast(text: string, title = '', action?: { label: string; run: () => void }) {
  toastHost?.remove();
  clearTimeout(toastTimer);
  const host = document.createElement('veil-toast');
  host.setAttribute('data-veil-toast', '');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    .t{position:fixed;right:20px;bottom:20px;z-index:2147483647;display:flex;gap:10px;align-items:center;
      background:#121211;color:#f5f5f0;font:500 14px/1.35 system-ui,-apple-system,'Segoe UI',sans-serif;
      padding:10px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.08);
      box-shadow:0 2px 6px rgba(0,0,0,.15),0 16px 40px -12px rgba(0,0,0,.45);max-width:380px}
    .bar{width:16px;height:7px;background:#f5f5f0;border-radius:2px;flex:none}
    button{all:unset;cursor:pointer;color:#ff8a75;font-weight:600;padding:2px 4px;border-radius:6px}
    button:hover{background:rgba(255,255,255,.08)}
    button:focus-visible{outline:2px solid #ff8a75;outline-offset:2px}
  </style><div class="t" role="status" aria-live="polite"><span class="bar"></span><span class="msg"></span></div>`;
  const box = root.querySelector('.t') as HTMLElement;
  box.title = title;
  (root.querySelector('.msg') as HTMLElement).textContent = text;
  if (action) {
    const sep = document.createElement('span');
    sep.textContent = '·';
    const btn = document.createElement('button');
    btn.textContent = action.label;
    btn.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the prompt box
    btn.addEventListener('click', () => {
      host.remove();
      action.run();
    });
    box.append(sep, btn);
  }
  document.documentElement.appendChild(host);
  toastHost = host;
  toastTimer = window.setTimeout(() => host.remove(), 6000);
}
