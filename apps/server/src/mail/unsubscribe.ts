// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Newsletter abbestellen (List-Unsubscribe, RFC 2369; mit einem Klick, RFC 8058). Der Weg steht im Kopf der Mail;
// benutzt wird er nur, wenn der Mensch auf „Unsubscribe“ drückt. Nie aus dem Text der Mail geraten, nie von selbst.
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { MailError } from "@based/brain/mail";
import { isPrivateAddress, publicLookup } from "../web-research.js";

/** Was im Kopf stand, geprüft und gekürzt; liegt beim zwischengespeicherten Inhalt der Mail. */
export interface ListInfo {
  /** Kennung der Liste (List-Id, sonst die Adresse zum Abbestellen) – damit „schon abbestellt“ auch an der nächsten Ausgabe steht. */
  id: string;
  /** https-Adresse, die ein POST ohne Rückfrage annimmt. */
  oneClick?: string | undefined;
  mail?: { to: string; subject: string; body: string } | undefined;
  /** Seite, auf der man sich selbst austrägt. */
  web?: string | undefined;
}

const ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+$/;
const MAX_URL = 4096;

function mailto(value: string): ListInfo["mail"] {
  let u: URL;
  try { u = new URL(value); } catch { return undefined; }
  let to: string;
  try { to = decodeURIComponent(u.pathname).trim(); } catch { return undefined; }
  if (to.length > 254 || !ADDRESS.test(to)) return undefined;
  // Nur Betreff und Text: Cc oder Bcc aus einer fremden Kopfzeile würden Mail an Dritte schicken.
  const line = (s: string | null) => [...(s ?? "")].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("").trim();
  return { to, subject: line(u.searchParams.get("subject")).slice(0, 500) || "unsubscribe", body: (u.searchParams.get("body") ?? "").slice(0, 2000) || "unsubscribe" };
}

function web(value: string): string | undefined {
  let u: URL;
  try { u = new URL(value); } catch { return undefined; }
  return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : undefined;
}

export function listInfo(headers: readonly { key: string; value: string }[]): ListInfo | undefined {
  const get = (key: string) => headers.find((h) => h.key.toLowerCase() === key)?.value.replace(/\s+/g, " ").trim() ?? "";
  const entries = [...get("list-unsubscribe").matchAll(/<([^<>]+)>/g)].map((m) => m[1]!.replace(/\s/g, "")).filter((s) => s.length <= MAX_URL).slice(0, 10);
  const mail = entries.map((e) => (/^mailto:/i.test(e) ? mailto(e) : undefined)).find((m) => m);
  const page = entries.map((e) => (/^https?:/i.test(e) ? web(e) : undefined)).find((m) => m);
  if (!mail && !page) return undefined;
  const secure = entries.map((e) => (/^https:/i.test(e) ? web(e) : undefined)).find((m) => m);
  const oneClick = secure && /(^|[\s;,])List-Unsubscribe=One-Click($|[\s;,])/i.test(get("list-unsubscribe-post")) ? secure : undefined;
  const id = (/<([^<>]+)>/.exec(get("list-id"))?.[1] ?? get("list-id")).toLowerCase().slice(0, 300) || (mail ? mail.to.toLowerCase() : new URL(page!).hostname);
  return { id, ...(oneClick ? { oneClick } : {}), ...(mail ? { mail } : {}), ...(page ? { web: page } : {}) };
}

/** `POST List-Unsubscribe=One-Click` (RFC 8058): nur https, nie ins eigene Netz, ohne Cookies, ohne Weiterleitungen. */
export function postOneClick(url: string): Promise<number> {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || (isIP(host) ? isPrivateAddress(host) : /(^|\.)(localhost|local|internal|ts\.net|home\.arpa)$/i.test(host)))
    return Promise.reject(new MailError("The unsubscribe address of this list is not a public web address.", 422));
  const body = "List-Unsubscribe=One-Click";
  return new Promise((resolve, reject) => {
    const req = httpsRequest(u, {
      method: "POST", lookup: publicLookup, timeout: 15_000, signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body), "User-Agent": "Mozilla/5.0 (compatible; Based)" },
    }, (res) => { res.on("error", () => undefined); resolve(res.statusCode ?? 0); res.destroy(); });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(body);
  });
}
