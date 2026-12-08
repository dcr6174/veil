#!/usr/bin/env node
/**
 * Checks the built extension in dist-extension/: manifest fields, permissions, and that every
 * file the manifest or the HTML pages reference exists. Exits non-zero on any problem.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(here, '..', process.argv[2] ?? 'dist-extension');
const errors = [];
const fail = (msg) => errors.push(msg);
const file = (rel) => join(dir, rel);
const mustExist = (rel, why) => {
  if (!rel || !existsSync(file(rel)) || !statSync(file(rel)).isFile()) fail(`missing file ${rel} (${why})`);
};

if (!existsSync(file('manifest.json'))) {
  console.error(`No manifest.json in ${dir}. Run npm run build:extension first.`);
  process.exit(1);
}
const m = JSON.parse(readFileSync(file('manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(resolve(here, '..', 'package.json'), 'utf8'));

// Required fields
if (m.manifest_version !== 3) fail('manifest_version must be 3');
if (!m.name) fail('name is required');
if (!/^\d+(\.\d+){0,3}$/.test(m.version ?? '')) fail(`version "${m.version}" is not a valid Chrome version`);
if (m.version !== pkg.version) fail(`manifest version ${m.version} differs from package.json ${pkg.version}`);
if (!m.description || m.description.length > 132) fail('description is required and must be at most 132 characters');

// Icons
for (const size of ['16', '32', '48', '128']) {
  const rel = m.icons?.[size];
  if (!rel) fail(`icons.${size} missing`);
  else {
    mustExist(rel, `icons.${size}`);
    if (existsSync(file(rel))) {
      const b = readFileSync(file(rel));
      const isPng = b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      if (!isPng) fail(`${rel} is not a PNG`);
      else if (b.readUInt32BE(16) !== Number(size) || b.readUInt32BE(20) !== Number(size))
        fail(`${rel} is ${b.readUInt32BE(16)}x${b.readUInt32BE(20)}, expected ${size}x${size}`);
    }
  }
}
for (const [size, rel] of Object.entries(m.action?.default_icon ?? {})) mustExist(rel, `action.default_icon.${size}`);

// Pages and scripts
mustExist(m.action?.default_popup, 'action.default_popup');
mustExist(m.options_ui?.page ?? m.options_page, 'options page');
mustExist(m.background?.service_worker, 'background.service_worker');
if (m.background?.type !== 'module') fail('background.type should be "module" (the worker is an ES module)');
if (!Array.isArray(m.content_scripts) || !m.content_scripts.length) fail('content_scripts missing');
for (const cs of m.content_scripts ?? []) {
  for (const js of cs.js ?? []) {
    mustExist(js, 'content_scripts.js');
    if (existsSync(file(js)) && /^\s*(import|export)\s/m.test(readFileSync(file(js), 'utf8')))
      fail(`${js} uses ES module syntax; content scripts must be classic scripts`);
  }
  for (const css of cs.css ?? []) mustExist(css, 'content_scripts.css');
  for (const pat of cs.matches ?? []) {
    if (!(m.host_permissions ?? []).includes(pat)) fail(`content script match ${pat} is not in host_permissions`);
  }
}

// Every local script/style referenced by the HTML pages, and every import in built JS
const pages = [m.action?.default_popup, m.options_ui?.page ?? m.options_page].filter(Boolean);
const seen = new Set();
const checkJs = (rel) => {
  if (seen.has(rel)) return;
  seen.add(rel);
  mustExist(rel, 'imported script');
  if (!existsSync(file(rel))) return;
  const src = readFileSync(file(rel), 'utf8');
  for (const [, spec] of src.matchAll(/\bimport\s*(?:[^'"]*?from\s*)?["'](\.{1,2}\/[^"']+)["']/g)) {
    checkJs(join(dirname(rel), spec));
  }
};
for (const page of pages) {
  if (!existsSync(file(page))) continue;
  const html = readFileSync(file(page), 'utf8');
  for (const [, attr] of html.matchAll(/\s(?:src|href)="([^"#]+)"/g)) {
    if (/^(https?:)?\/\//.test(attr)) fail(`${page} references a remote URL ${attr}`);
    else if (!attr.startsWith('data:')) {
      const rel = join(dirname(page), attr);
      attr.endsWith('.js') ? checkJs(rel) : mustExist(rel, `referenced by ${page}`);
    }
  }
}
if (m.background?.service_worker) checkJs(m.background.service_worker);

// Permissions: keep them minimal
const allowed = new Set(['storage', 'contextMenus', 'activeTab', 'scripting', 'clipboardWrite']);
for (const p of m.permissions ?? []) if (!allowed.has(p)) fail(`unexpected permission "${p}"`);
for (const p of ['storage', 'contextMenus']) if (!(m.permissions ?? []).includes(p)) fail(`permission "${p}" is required`);
for (const h of m.host_permissions ?? []) {
  if (h === '<all_urls>' || /^\*:|:\/\/\*\//.test(h)) fail(`host_permissions must list specific sites, got ${h}`);
}
if ((m.permissions ?? []).some((p) => p.includes('://') || p === '<all_urls>')) fail('host patterns belong in host_permissions');

// No remote code or network access in the shipped bundle
for (const rel of seen) {
  if (!existsSync(file(rel))) continue;
  const src = readFileSync(file(rel), 'utf8');
  if (/\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket|navigator\.sendBeacon/.test(src)) fail(`${rel} contains a network call`);
}
for (const cs of m.content_scripts ?? []) {
  for (const js of cs.js ?? []) {
    if (existsSync(file(js)) && /\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket|navigator\.sendBeacon/.test(readFileSync(file(js), 'utf8')))
      fail(`${js} contains a network call`);
  }
}

if (errors.length) {
  console.error(`Extension validation failed (${errors.length}):\n` + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}
console.log(`Extension OK: ${m.name} ${m.version}, ${seen.size} scripts checked, permissions: ${m.permissions.join(', ')}`);
