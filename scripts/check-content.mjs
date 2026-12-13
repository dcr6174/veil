#!/usr/bin/env node
// Run after build:extension. Exercise the actual bundle without installing an extension.
// Only Chrome storage and messaging are simulated. Every page request stays in this fixture.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const bundle = fileURLToPath(new URL('../dist-extension/content.js', import.meta.url));
const url = 'https://chatgpt.com/veil-test';

async function fixture(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(4000);
  await page.route('**/*', (route) => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: '<textarea></textarea><input type="email"><div contenteditable></div>' })
    : route.abort());
  await page.goto(url);
  await page.evaluate(() => {
    const sync = new Promise((resolve, reject) => {
      window.settings = (s) => resolve({ settings: s });
      window.failSettings = () => reject(new Error('Settings unavailable'));
    });
    const session = new Promise((resolve) => { window.load = resolve; });
    window.writes = [];
    window.chrome ??= {};
    chrome.storage = { sync: { get: () => sync }, onChanged: { addListener: (fn) => { window.change = fn; } } };
    chrome.runtime = {
      onMessage: { addListener: (fn) => { window.message = (msg) => new Promise((r) => fn(msg, {}, r)); } },
      sendMessage: async (msg) => msg.type === 'vault:load' ? session : writes.push(msg.entries),
    };
    window.paste = (text, selector = 'textarea') => {
      const el = document.querySelector(selector);
      el.focus();
      const data = new DataTransfer();
      data.setData('text/plain', text);
      return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    };
  });
  await page.addScriptTag({ path: bundle });
  return page;
}

test('custom settings and the saved tab vault must both arrive before paste', async (t) => {
  const page = await fixture(t);
  assert.equal(await page.evaluate(() => paste('Project Finch')), false);
  assert.match(await page.locator('veil-toast .msg').innerText(), /again/i);
  await page.evaluate(() => settings({ custom: ['Project Finch'] }));
  assert.equal(await page.evaluate(() => paste('new@example.test')), false);
  assert.equal(await page.inputValue('textarea'), '');
  assert.equal(await page.evaluate(() => writes.length), 0);
  await page.evaluate(() => load([['[EMAIL_1]', 'old@example.test']]));
  await page.evaluate(() => paste('Project Finch new@example.test'));
  assert.equal(await page.inputValue('textarea'), '[CUSTOM_1] [EMAIL_2]');
  assert.deepEqual(await page.evaluate(() => writes.at(-1)), [
    ['[EMAIL_1]', 'old@example.test'], ['[CUSTOM_1]', 'Project Finch'], ['[EMAIL_2]', 'new@example.test'],
  ]);
  await page.locator('veil-toast button').click();
  assert.equal(await page.inputValue('textarea'), 'Project Finch new@example.test');
});

test('a newer site switch wins over stale settings and a missing vault fails safely', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    change({ settings: { newValue: { disabledSites: ['chatgpt.com'] } } }, 'sync');
    settings({});
    load(undefined);
  });
  assert.equal(await page.evaluate(() => paste('new@example.test')), true);
  await page.evaluate(() => change({ settings: { newValue: {} } }, 'sync'));
  assert.equal(await page.evaluate(() => paste('new@example.test')), false);
  assert.match(await page.locator('veil-toast .msg').innerText(), /reload/i);
  assert.equal(await page.evaluate(() => writes.length), 0);
});

test('clearing the vault while loading cannot bring back an old value', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    settings({});
    window.cleared = message({ type: 'vault:clear' });
    load([['[EMAIL_1]', 'old@example.test']]);
  });
  assert.equal(await page.evaluate(() => cleared), true);
  assert.deepEqual(await page.evaluate(async () => (await message({ type: 'vault:get' })).entries), []);
  assert.deepEqual(await page.evaluate(() => writes.at(-1)), []);
});

test('a settings error cannot let a delayed vault resurrect cleared data', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => { window.cleared = message({ type: 'vault:clear' }); failSettings(); });
  await page.evaluate(() => load([['[EMAIL_1]', 'old@example.test']]));
  assert.equal(await page.evaluate(() => cleared), true);
  assert.deepEqual(await page.evaluate(async () => (await message({ type: 'vault:get' })).entries), []);
  assert.equal(await page.evaluate(() => paste('project notes')), false);
  assert.match(await page.locator('veil-toast .msg').innerText(), /reload/i);
});

test('clean text passes, overlapping matches in rich text mask, and email inputs support Undo', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => { settings({ custom: ['Alex Doe'] }); load([]); });
  assert.equal(await page.evaluate(() => paste('All clear')), true);
  await page.evaluate(() => paste('Ask Alex Doe@example.test now', 'div'));
  assert.equal(await page.innerText('div'), 'Ask [CUSTOM_1] now');
  await page.evaluate(() => paste('user@example.test', 'input'));
  assert.equal(await page.inputValue('input'), '[EMAIL_1]');
  await page.locator('veil-toast button').click();
  assert.equal(await page.inputValue('input'), 'user@example.test');
});
