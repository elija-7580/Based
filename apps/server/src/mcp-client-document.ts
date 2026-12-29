// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Apps, die sich nicht registrieren, sondern sich mit einer Adresse ausweisen (Client ID Metadata Documents,
// draft-ietf-oauth-client-id-metadata-document, bevorzugt in MCP 2026-07-28; so meldet sich ChatGPT). Unter der Adresse
// steht, wie die App heißt und wohin die Anmeldung zurückführt. Holen heißt noch nichts erlauben: das tut der Besitzer
// auf der Anmeldeseite, und wohin sie zurückführen darf, begrenzt weiter `redirectKey` in mcp-oauth.ts.
//
// Der Abruf kommt vor jeder Anmeldung, also von jedem auslösbar: nur https, nichts im eigenen Netz, keine Umleitung,
// 8 Sekunden, wenige zugleich, Antworten gemerkt (auch Fehlschläge).
import { guardedGet } from "./web-research.js";

export interface OAuthClient { id: string; name: string; redirects: string[] }
export type GetDocument = (url: string) => Promise<{ status: number; body: Buffer }>;

export const DOCUMENT_TTL_MS = 60 * 60_000;
export const DOCUMENT_RETRY_MS = 60_000;
const MAX_DOCUMENT_BYTES = 64 * 1024, MAX_KNOWN = 100, MAX_AT_ONCE = 4;
/** So viele neue Adressen fragt der Server je Minute höchstens an. */
export const MAX_DOCUMENTS_PER_MINUTE = 30;

const publicGet: GetDocument = (url) => guardedGet(url, { httpsOnly: true, noRedirects: true, totalMs: 8_000 });

/** Name einer App für Anzeige und Geräteliste: eine Zeile, höchstens 60 Zeichen. */
export const appName = (name: unknown): string =>
  (typeof name === "string" ? [...name].map((c) => (c < " " || c === "\u007f" ? " " : c)).join("").trim().slice(0, 60) : "") || "AI app";

/** Eine Adresse, die eine App ausweisen kann: https mit Pfad, ohne Anmeldedaten, Anker und fremden Port, genau so geschrieben. */
export function isDocumentURL(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 300 || !value.startsWith("https://")) return false;
  let u: URL;
  try { u = new URL(value); } catch { return false; }
  return u.href === value && u.pathname !== "/" && !u.username && !u.password && !value.includes("#") && !u.port;
}

/** Prüft das Dokument; `undefined`, wenn es diese App nicht ausweist. */
export function parseDocument(url: string, body: Buffer): OAuthClient | undefined {
  if (body.length > MAX_DOCUMENT_BYTES) return undefined;
  let v: unknown;
  try { v = JSON.parse(body.toString("utf8")); } catch { return undefined; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const d = v as Record<string, unknown>;
  const redirects = d.redirect_uris;
  if (d.client_id !== url || !Array.isArray(redirects) || redirects.length === 0 || redirects.length > 50 || !redirects.every((r) => typeof r === "string")) return undefined;
  // Ein gemeinsames Geheimnis kann in einem öffentlichen Dokument nicht stehen.
  if (d.client_secret !== undefined || (typeof d.token_endpoint_auth_method === "string" && d.token_endpoint_auth_method.startsWith("client_secret"))) return undefined;
  return { id: url, name: appName(d.client_name), redirects: redirects as string[] };
}

export class ClientDocuments {
  private readonly known = new Map<string, { until: number; client: OAuthClient | undefined }>();
  private readonly running = new Map<string, Promise<OAuthClient | undefined>>();
  private minute = { start: 0, count: 0 };

  constructor(private readonly get: GetDocument = publicGet, private readonly now: () => number = Date.now) {}

  /** Die App hinter der Adresse; `undefined`, wenn sie nicht zu holen oder ungültig ist. */
  async client(url: string): Promise<OAuthClient | undefined> {
    const now = this.now();
    const hit = this.known.get(url);
    if (hit && hit.until > now) return hit.client;
    const same = this.running.get(url);
    if (same) return same;
    if (now - this.minute.start >= 60_000) this.minute = { start: now, count: 0 };
    if (this.running.size >= MAX_AT_ONCE || this.minute.count >= MAX_DOCUMENTS_PER_MINUTE) return undefined;
    this.minute.count++;
    const work = (async () => {
      let client: OAuthClient | undefined;
      try {
        const r = await this.get(url);
        if (r.status === 200) client = parseDocument(url, r.body);
      } catch { /* nicht erreichbar: wie ungültig */ }
      this.known.delete(url);
      while (this.known.size >= MAX_KNOWN) this.known.delete(this.known.keys().next().value!);
      this.known.set(url, { until: this.now() + (client ? DOCUMENT_TTL_MS : DOCUMENT_RETRY_MS), client });
      return client;
    })();
    this.running.set(url, work);
    try { return await work; } finally { this.running.delete(url); }
  }
}
