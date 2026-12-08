#!/usr/bin/env node
/**
 * Loads dist-extension/ unpacked in Playwright Chromium and checks paste masking end to end.
 * The chat site is a local test page served at https://chatgpt.com/ through request routing,
 * so nothing goes over the network.
 *
 * Needs Playwright with a Chromium build available (not a project dependency):
 *   npm run build:extension && node scripts/e2e-extension.mjs
 */
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ext = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist-extension');

const PAGE = `<!doctype html><title>Test chat</title>
<textarea id="ta" rows="4" cols="60"></textarea>
<div id="ce" contenteditable="true" style="border:1px solid #ccc;min-height:40px"></div>`;

const profile = mkdtempSync(join(tmpdir(), 'veil-e2e-'));
const ctx = await chromium.launchPersistentContext(profile, {
  headless: true,
  channel: 'chromium',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const results = [];
const step = async (name, fn) => {
  await fn();
  results.push(name);
  console.log(`ok - ${name}`);
};

try {
  await ctx.route(/^https:\/\/chatgpt\.com\//, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: PAGE }),
  );
  await ctx.route(/^https?:\/\/(?!chatgpt\.com\/)/, (route) => route.abort());

  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent('serviceworker');

  const page = await ctx.newPage();
  await page.goto('https://chatgpt.com/test');
  await page.waitForTimeout(500);

  const paste = (sel, text) =>
    page.evaluate(
      ([sel, text]) => {
        const el = document.querySelector(sel);
        el.focus();
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      },
      [sel, text],
    );

  await step('textarea paste is masked and a toast appears', async () => {
    await paste('#ta', 'Mail meera@example.com, card 4111 1111 1111 1111');
    assert.equal(await page.inputValue('#ta'), 'Mail [EMAIL_1], card [CARD_1]');
    const toast = page.locator('veil-toast .t');
    await toast.waitFor();
    assert.match(await toast.innerText(), /Veil masked 2 items\s*·\s*Undo/);
  });

  await step('Undo puts the original text back', async () => {
    await page.locator('veil-toast button').click();
    assert.equal(await page.inputValue('#ta'), 'Mail meera@example.com, card 4111 1111 1111 1111');
  });

  await step('clean text is pasted untouched (Veil does not intervene)', async () => {
    await page.fill('#ta', '');
    await paste('#ta', 'Summarise this paragraph about rivers.');
    // A synthetic paste has no default action, so an untouched textarea stays empty.
    assert.equal(await page.inputValue('#ta'), '');
  });

  await step('contenteditable paste is masked', async () => {
    await paste('#ce', 'Call +91 98765 43210');
    assert.equal((await page.locator('#ce').innerText()).trim(), 'Call [PHONE_1]');
  });

  await step('Undo in contenteditable restores the original value', async () => {
    await page.locator('veil-toast button').click();
    await page.waitForTimeout(100);
    assert.equal((await page.locator('#ce').innerText()).trim(), 'Call +91 98765 43210');
  });

  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://chatgpt.com/*' }))[0].id);

  await step('vault is saved in chrome.storage.session, not sync or local', async () => {
    const stored = await sw.evaluate(async (id) => {
      const s = await chrome.storage.session.get(`vault:${id}`);
      const l = await chrome.storage.local.get(null);
      const y = await chrome.storage.sync.get(null);
      return { s: s[`vault:${id}`], local: JSON.stringify(l), sync: JSON.stringify(y) };
    }, tabId);
    assert.deepEqual(Object.fromEntries(stored.s), {
      '[EMAIL_1]': 'meera@example.com',
      '[CARD_1]': '4111 1111 1111 1111',
      '[PHONE_1]': '+91 98765 43210',
    });
    assert.ok(!/meera|4111|98765/.test(stored.local + stored.sync));
  });

  await step('vault survives a reload in the same tab', async () => {
    await page.reload();
    await page.waitForTimeout(500);
    await paste('#ta', 'MEERA@example.com and ravi@example.com');
    assert.equal(await page.inputValue('#ta'), '[EMAIL_1] and [EMAIL_2]');
  });

  await step('restore message (used by the context menu) restores placeholders', async () => {
    const r = await sw.evaluate(
      (id) => chrome.tabs.sendMessage(id, { type: 'restore', text: 'Thanks [EMAIL_1], card CARD_1' }),
      tabId,
    );
    assert.equal(r.text, 'Thanks meera@example.com, card 4111 1111 1111 1111');
    assert.equal(r.restored, 2);
  });

  await step('switching the site off in settings stops masking', async () => {
    await sw.evaluate(() =>
      chrome.storage.sync.set({ settings: { kinds: {}, custom: [], sites: [], disabledSites: ['chatgpt.com'] } }),
    );
    await page.waitForTimeout(200);
    await page.fill('#ta', '');
    await paste('#ta', 'x@example.com');
    assert.equal(await page.inputValue('#ta'), '');
    await sw.evaluate(() => chrome.storage.sync.remove('settings'));
  });

  await step('popup and options pages render without errors', async () => {
    const id = new URL(sw.url()).host;
    for (const p of ['popup.html', 'options.html']) {
      const errs = [];
      const pg = await ctx.newPage();
      pg.on('pageerror', (e) => errs.push(String(e)));
      pg.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
      await pg.goto(`chrome-extension://${id}/${p}`);
      await pg.waitForTimeout(300);
      assert.deepEqual(errs, [], `${p}: ${errs.join('; ')}`);
      if (p === 'options.html') assert.equal(await pg.locator('#kinds input').count(), 11);
      await pg.close();
    }
  });

  await step('real keyboard paste (Ctrl+V from the system clipboard) is masked', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://chatgpt.com' });
    await page.fill('#ta', '');
    await page.focus('#ta');
    await page.evaluate(() => navigator.clipboard.writeText('key sk-proj-Zq8rT2vXb7LmN4pQ9sW1yK3eH6 here'));
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(200);
    assert.equal(await page.inputValue('#ta'), 'key [SECRET_1] here');
    // Clean text goes through the browser's normal paste.
    await page.fill('#ta', '');
    await page.evaluate(() => navigator.clipboard.writeText('nothing private here'));
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(200);
    assert.equal(await page.inputValue('#ta'), 'nothing private here');
  });

  console.log(`\n${results.length} checks passed`);
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
}
