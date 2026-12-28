// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { randomBytes } from "node:crypto";

// Shared frame of the standalone pages on the restricted share port (booking, forms). No app bundle, cookie, tracking,
// font or third-party resources.
export const PUBLIC_STYLE = String.raw`*{box-sizing:border-box}
:root{color-scheme:light dark;--bg:#f1f1ee;--surface:white;--ink:#262622;--dim:#60605a;--line:#dfdfd9;--accent:#e7ce6a}
@media(prefers-color-scheme:dark){:root{--bg:#141414;--surface:#222220;--ink:#f6f6ef;--dim:#bebeb8;--line:#484843}}
body{margin:0;color:var(--ink);background:var(--bg);font:1rem/1.5 system-ui,-apple-system,sans-serif;padding:clamp(1rem,6vw,5rem) 1rem}
main{max-width:36rem;margin:auto}
header{display:flex;align-items:center;gap:.5rem;font-size:1.16rem;letter-spacing:-.03em;font-weight:650;margin-bottom:1rem}
header svg{width:2.25rem;height:2.25rem}
section{padding:clamp(1.25rem,5vw,2.5rem);background:var(--surface);border-radius:1.5rem}
h1{margin:0 0 .35rem;font-size:clamp(1.5rem,5vw,2rem);line-height:1.2;letter-spacing:-.04em;overflow-wrap:anywhere}
p{margin:.45rem 0 0;color:var(--dim);font-size:.9rem}
label,legend{font-weight:600;font-size:.9rem}form>label,fieldset{display:block;margin-top:1.25rem}
input,select,button,a{font:inherit;color:inherit;border:1px solid var(--line);padding:.75rem;border-radius:.7rem;background:var(--surface)}
input,select,button{display:block;width:100%;min-height:2.9rem;margin-top:.4rem;font-size:1rem;font-weight:400}
select,button,a{cursor:pointer}fieldset{border:0;padding:0;margin-inline:0;min-width:0}
:focus-visible{outline:.2rem solid var(--accent);outline-offset:.15rem}
button,a{background:var(--ink);color:var(--surface);border-color:var(--ink);font-weight:600;margin-top:1.25rem;text-decoration:none;text-align:center;display:block}button:disabled{opacity:.55}
#status:not(:empty){font-weight:550;color:var(--ink);margin-top:1rem}#status:focus{outline:none}
[hidden]{display:none!important}`;

export const PUBLIC_BRAND = String.raw`<header><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><path d="M38.3 63.8Q35.5 78.8 19.5 79.8" fill="none" stroke="currentColor" stroke-width="6.6" stroke-linecap="round"/><path transform="translate(16.7 80.2) rotate(56) scale(.75)" d="M-5 -6L5 -6C9 -1 19 -1 20 5Q20 7 17 7L-5 7Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M58 63.8Q74.9 71.3 76.8 85.4" fill="none" stroke="currentColor" stroke-width="6.6" stroke-linecap="round"/><path transform="translate(76.8 88.2) rotate(-16) scale(.75)" d="M-5 -6L5 -6C9 -1 19 -1 20 5Q20 7 17 7L-5 7Z" fill="currentColor" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M21.1 62.9 29.9 7.2 62.8 12.4Q73.7 14.2 79.2 18.8Q84.7 23.3 83.5 30.9Q82.8 34.9 80.3 37.8Q77.7 40.7 72.8 41.9Q77.9 44.5 79.7 47.9Q81.4 51.4 80.7 55.8Q79.5 63.8 72.7 66.9Q65.9 70 54.6 68.3ZM61 23.8 43.8 21.1 42.1 31.9 59.3 34.7Q67.2 35.9 68 30.8L68.1 30.1Q68.9 25.1 61 23.8ZM38.6 53.8 56.5 56.7Q64.6 57.9 65.4 52.5L65.5 51.8Q66.3 46.8 58.2 45.5L40.4 42.7Z" fill="currentColor"/></svg>Based</header>`;

/** The one nonce of a response: `html` marks its style and script tags with `__NONCE__`. */
export function publicPage(html: string, status = 200) {
  const nonce = randomBytes(18).toString("base64");
  return {
    status,
    headers: {
      "Content-Security-Policy": "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
    html: html.replaceAll('nonce="__NONCE__"', `nonce="${nonce}"`),
  };
}

/** HTTPS address of the share gate, or nothing when it is not set up. */
export function shareGateURL(raw?: string) {
  try {
    const u = new URL(raw ?? "");
    if (u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash)
      return u.href.replace(/\/+$/, "");
  } catch { /* Sharing is optional. Never infer a public host from an incoming Host header. */ }
  return undefined;
}
