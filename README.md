# Veil

**Paste into AI without leaking the details.**

Veil swaps personal and secret data in your text for placeholders like `[EMAIL_1]` before you paste it into ChatGPT, Claude, Gemini or any other assistant. When the reply comes back, paste it into Veil and the real values are put back.

Everything runs in your browser. There is no server, no account and no analytics. Your text is never stored; only your choice of what to mask is remembered in `localStorage`.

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

## Develop

```bash
npm install
npm run dev      # local server
npm test         # 16 unit tests for detection, masking and restore
npm run build    # static site in dist/
```

The detection logic lives in [`src/detect.ts`](src/detect.ts) and [`src/mask.ts`](src/mask.ts). Neither touches the DOM, so they can be reused in a browser extension or a Node script.

## Ideas

- Browser extension that masks on paste into chat sites
- Name detection with a small on-device NER model
- Export and import the placeholder key for long conversations

## License

MIT
