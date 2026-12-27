// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { joinTarget } from "./join.js";
import type { SyncConfig } from "../worker/protocol.js";

/** Custom links are opened by the installed app. Older bdo_ links are accepted for manual paste only. */
export function pairingLink(url: string, token: string): string {
  return "based://pair?" + new URLSearchParams({ url, token });
}

/** Short code for a device without a camera, typed next to the server address (apps/server/src/pairing.ts). */
const SHORT_CODE = /^[2-9A-HJKMNP-Z]{4}[-\s]?[2-9A-HJKMNP-Z]{4}$/i;

/** A single-use invitation: the ticket from a link or QR code, or the short code typed by hand. Never a device token. */
export const isInvitation = (token: string) => token.startsWith("bdp_") || SHORT_CODE.test(token.trim());

/** A browser invitation can only use the current trusted HTTPS app, never a remote host from the server response. */
export function webPairingLink(app: string, url: string, ticket: string): string | undefined {
  if (!/^bdp_[\w-]+$/.test(ticket)) return;
  try {
    const base = new URL(app);
    const server = new URL(url);
    if (base.protocol !== "https:" || server.protocol !== "https:" || base.username || base.password) return;
    if ([base, server].some((u) => /^(localhost|127\.|\[::1\]|tauri\.localhost$)/.test(u.hostname))) return;
    const target = joinTarget({ url, token: ticket });
    return base.origin + base.pathname + "#pair?" + new URLSearchParams({ url: target.url, token: ticket });
  } catch { return; }
}

export function parsePairingLink(input: string): SyncConfig | undefined {
  const link = input.trim();
  if (link.length > 2048) return;
  const native = link.startsWith("based://pair?");
  let payload = link;
  if (!native && /^https?:\/\//.test(link)) {
    try { payload = new URL(link).hash; } catch { return; }
  }
  if (!native && !payload.startsWith("#pair?")) return;
  const values = new URLSearchParams(payload.slice(payload.indexOf("?") + 1));
  if (values.getAll("url").length !== 1 || values.getAll("token").length !== 1) return;
  const url = values.get("url")!, token = values.get("token")!;
  if (!/^bdp_[\w-]+$/.test(token) && !(native && /^bdo_[\w-]+$/.test(token))) return;
  try { return joinTarget({ url, token }); } catch { return; }
}

const LINK = /^based:\/\/|#pair\?/i;
/** Eine Kopplung und keine Adresse, ob sie gilt oder nicht. */
export const linkLike = (input: string) => LINK.test(input.trim());
/** Wie viele Zeichen `now` an der Stelle neu hat, an der es sich von `before` unterscheidet. */
function inserted(before: string, now: string): number {
  const most = Math.min(before.length, now.length);
  let start = 0, end = 0;
  while (start < most && before[start] === now[start]) start++;
  while (end < most - start && before[before.length - 1 - end] === now[now.length - 1 - end]) end++;
  return now.length - start - end;
}
/** Ein Link in Arbeit ist erst fertig, wenn man verbindet: Vorher weder lesen noch verwerfen (Astra, 26.12.2026). Das
 *  gilt fürs Tippen, Ersetzen und Löschen und für Stücke, die einen angefangenen Link noch nicht gültig machen. */
export const typingLink = (before: string, now: string) =>
  linkLike(now) && (inserted(before, now) <= 1 || (linkLike(before) && !parsePairingLink(now)));

export type Invitation = { config: SyncConfig } | { error: string };
let pending: Invitation | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function publish(value?: Invitation) {
  clearTimeout(timeout);
  pending = value;
  if (value) timeout = setTimeout(() => publish(), 120_000);
  listeners.forEach((listener) => listener());
}

/** Volatile only. The owner must review and press Connect on the receiving device. */
export const pairingInbox = {
  get: () => pending,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
  receive(link: string) {
    const config = parsePairingLink(link);
    publish(config?.token.startsWith("bdp_") ? { config } : { error: "Invalid pairing link. Create a new link on your other device." });
  },
  clear() { if (pending) publish(); },
};

/** Clear even malformed links before recording diagnostics or starting navigation. */
export function capturePairingFragment() {
  const { hash, pathname, search } = location;
  if (!hash.startsWith("#pair?")) return false;
  history.replaceState(history.state, "", pathname + search);
  if (!search) pairingInbox.receive(hash);
  return true;
}
