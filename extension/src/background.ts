/**
 * Background service worker: stores each tab's vault in chrome.storage.session (memory only,
 * cleared when the browser closes), owns the "Restore Veil placeholders" menu item and registers
 * the content script on sites the user added. No network requests.
 */
import { Vault } from '../../src/mask';
import { normalizeSettings, SETTINGS_KEY } from './settings';
import { originPatterns } from './sites';
import { vaultKey, type Message, type VaultEntries } from './messages';

const MENU_ID = 'veil-restore';
const USER_SCRIPT_ID = 'veil-user-sites';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: 'Restore Veil placeholders', contexts: ['selection'] });
  void syncUserSites();
});
chrome.runtime.onStartup.addListener(() => void syncUserSites());
chrome.permissions.onAdded.addListener(() => void syncUserSites());
chrome.permissions.onRemoved.addListener(() => void syncUserSites());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes[SETTINGS_KEY]) void syncUserSites();
});

chrome.tabs.onRemoved.addListener((tabId) => void chrome.storage.session.remove(vaultKey(tabId)));

chrome.runtime.onMessage.addListener((msg: Message, sender, reply) => {
  const tabId = sender.tab?.id;
  if (tabId === undefined) return false;
  if (msg.type === 'vault:save') {
    const key = vaultKey(tabId);
    const p = msg.entries.length
      ? chrome.storage.session.set({ [key]: msg.entries })
      : chrome.storage.session.remove(key);
    p.then(() => reply(true));
    return true;
  }
  if (msg.type === 'vault:load') {
    loadEntries(tabId).then(reply);
    return true;
  }
  return false;
});

async function loadEntries(tabId: number): Promise<VaultEntries> {
  const key = vaultKey(tabId);
  const r = await chrome.storage.session.get(key);
  return Array.isArray(r[key]) ? (r[key] as VaultEntries) : [];
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || tab?.id === undefined) return;
  const text = info.selectionText ?? '';
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'restore', text } satisfies Message, { frameId: info.frameId });
  } catch {
    // No Veil content script in this page (another site): restore with the tab's saved vault and
    // copy through a one-off script. The menu click grants activeTab for this tab.
    const vault = Vault.fromEntries(await loadEntries(tab.id));
    const r = vault.restore(text);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: info.frameId ? [info.frameId] : undefined },
      func: (out: string) => {
        const ta = document.createElement('textarea');
        ta.value = out;
        ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
        document.documentElement.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      },
      args: [r.text],
    });
  }
});

/** Register the content script for user-added sites the user has granted access to. */
async function syncUserSites() {
  const settings = normalizeSettings((await chrome.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY]);
  const matches: string[] = [];
  for (const site of settings.sites) {
    const origins = originPatterns(site);
    if (await chrome.permissions.contains({ origins })) matches.push(...origins);
  }
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [USER_SCRIPT_ID] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [USER_SCRIPT_ID] });
  if (matches.length) {
    await chrome.scripting.registerContentScripts([
      { id: USER_SCRIPT_ID, matches, js: ['content.js'], runAt: 'document_idle', persistAcrossSessions: true },
    ]);
  }
}
