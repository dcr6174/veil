# Veil

Mask sensitive details before sharing a prompt. In the web app, replace the example with `Ask Alex Doe@example.test now` and add `Alex Doe` to your custom words. The whole name and address should become one placeholder. Paste the masked text into the reply field in the same tab to recover the original.

Review the masked text before copying it. Pattern matching can miss private details. Clearing the vault removes the values needed to restore earlier replies.

Veil swaps personal and secret data in your text for placeholders like `[EMAIL_1]` before you paste it into ChatGPT, Claude, Gemini or any other assistant. When the reply comes back, paste it into Veil and the real values are put back.

Everything runs in your browser. There is no server, no account and no analytics. The web app keeps message text in the tab. It saves your detection settings, including custom words, in `localStorage`. Avoid entering sensitive terms on a shared device. See the separate extension storage notes below.

## Screenshots

| Web app | Extension popup | Extension options |
| --- | --- | --- |
| ![Veil web app: paste, copy the masked text, paste the reply to restore](docs/screenshots/web-desktop-light.png) | ![Extension popup](docs/screenshots/ext-popup-active-light.png) | ![Extension options](docs/screenshots/ext-options-light.png) |

Dark mode, mobile and other states are in [`docs/screenshots`](docs/screenshots).

## What it finds

| Kind | How |
| --- | --- |
| Email addresses | Pattern |
| Phone numbers | International, Indian, US and UK formats; 10–15 digits |
| Payment cards | 13–19 digits, **Luhn** checksum |
| IBANs | **mod-97** checksum |
| Aadhaar | 12 digits, **Verhoeff** checksum |
| PAN (India), US SSN | Format rules |
| IPv4 / IPv6 | Range-checked |
| API keys and tokens | OpenAI, Anthropic, GitHub, AWS, Google, Slack, JWTs, PEM private keys |
| Secrets in URLs | `token=`, `api_key=`, `signature=` and similar query values |
| Your own words | Names, clients, codenames you list |

The same value always gets the same placeholder (`anil@corp.com` and `ANIL@corp.com` are both `[EMAIL_1]`), so the AI can still tell people apart. Restoring tolerates AIs that drop or escape the brackets.

> Patterns miss things, such as names you have not listed or unusual formats. Read the masked text before you send it.

## Extension

The `extension/` folder is a Chrome (Manifest V3) extension that masks on paste, so you never have to copy text through the web page first. It bundles the same `src/detect.ts` and `src/mask.ts`.

### Install (unpacked)

```bash
npm ci
npm run build:extension      # writes dist-extension/
npm run validate:extension   # checks the manifest and every referenced file
```

Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `dist-extension` folder.

### How it works

- On chatgpt.com, claude.ai and gemini.google.com (plus any site you add in Options), Veil listens for paste into a text box or rich editor. If the pasted text contains anything it would mask, it inserts the masked version instead and shows a small toast: *Veil masked 3 items · Undo*. Undo puts the original text back. Text with nothing to mask is pasted as normal.
- Each tab has its own key (vault). It lives in the content script's memory and in `chrome.storage.session`, so it survives a reload of the same tab but is cleared when the browser closes or the tab is closed. Values are never written to `chrome.storage.sync` or `chrome.storage.local`.
- If you paste before your settings and tab key finish loading, Veil stops the paste and asks you to try again. It never queues clipboard text for later. If loading fails, reload the tab and check the masked text before sending.
- To restore, select the AI's reply and right-click **Restore Veil placeholders**: the restored text is copied to your clipboard. Or open the popup and paste the reply into **Restore**.
- The popup shows whether Veil is on for the current site (with an on/off switch), how many values are masked in this tab, the placeholder key, and **Clear key**.
- Options: which kinds to mask, your own words, and the site list. These settings (including your own words) are kept in `chrome.storage.sync`, so they follow your Chrome profile if Chrome sync is on.

### Permissions and why

| Permission | Why |
| --- | --- |
| `storage` | Settings (sync) and the per-tab key (session, memory only) |
| `contextMenus` | The *Restore Veil placeholders* menu item |
| `activeTab`, `scripting` | Copy restored text on a page without Veil's content script, and register the content script on sites you add |
| `clipboardWrite` | Copy restored text after a menu click |
| Host access to chatgpt.com, claude.ai, gemini.google.com | Run the paste handler there, and nowhere else |
| Optional host access (`https://*/*`) | Requested one site at a time, only when you add that site in Options |

The extension makes no network requests: there is no `fetch` in the bundle (the validator checks this) and the extension pages' CSP sets `connect-src 'none'`.

### Testing

`npm test` covers the paste decision (`shouldMask`), site matching, settings parsing, toast text and undo. `npm run e2e:extension` loads the built extension in Playwright Chromium (not a project dependency; it must already be installed) against a local test page served at `https://chatgpt.com/` through request routing, and checks paste masking, Undo, reload persistence, restore and the site switch.

For a local browser check without installing the extension, run `npm run build:extension` and then `node --test scripts/check-content.mjs`. This uses Playwright and Chromium, with simulated Chrome storage and messages. It covers delayed startup, clearing the tab key, a site switch, rich text and email field Undo. Keep the installed-extension test for Chrome permissions and service-worker behavior.

Rich editors differ. Veil hands them a synthetic paste event carrying the masked text, falling back to `insertText`. If a site changes its editor and masking stops working, please open an issue.

## Develop

Use Node.js 22 and npm. Run `npm run check` after installation for the web build, tests, extension build and manifest validation.

```bash
npm ci
npm run dev      # local server
npm test         # unit tests for detection, masking, restore and the extension's paste logic
npm run build    # static site in dist/
```

The detection logic lives in [`src/detect.ts`](src/detect.ts) and [`src/mask.ts`](src/mask.ts). Neither touches the DOM, so the web app and the extension share them.

## Ideas

- Name detection with a small on-device NER model
- Export and import the placeholder key for long conversations

## License

MIT
