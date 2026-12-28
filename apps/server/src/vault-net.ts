// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was alle Tresore gemeinsam haben (vaults.ts): die Form eines Eintrags und eine sparsame Anfrage. Der Based-Server
// spricht den Tresor an, nie die App; Adressen kommen nur vom Besitzer.
import { isIP } from "node:net";
import type { VaultPlace } from "@based/brain/secrets";
import { SecretError } from "./secrets-net.js";

export interface VaultNet { fetch: typeof fetch; signal?: AbortSignal | undefined }
export interface Entry { id: string; name: string; user?: string; places: VaultPlace[]; where?: string }
/** `hidden`: ein Geheimnis und nicht bloß Text; danach wird sortiert und gefiltert. */
export interface EntryField { id: string; label: string; value: string; hidden: boolean }
export interface OpenEntry { name: string; user?: string; places: VaultPlace[]; fields: EntryField[] }
/** Ein verbundener Tresor. Nur `read` holt Werte, und immer frisch. */
export interface Vault {
  list(net: VaultNet): Promise<Entry[]>;
  read(id: string, net: VaultNet): Promise<OpenEntry>;
}

/** Der Tresor nimmt die Anmeldung nicht mehr an: neu verbinden. */
export class VaultSignInError extends SecretError {
  constructor(message = "The vault no longer accepts this sign-in. Connect it again in Settings, Connections, Passwords and keys.", field?: string) { super(message, 401, field); }
}

export const GONE = "This entry is no longer in the vault, or Based may not open it.";
const ANSWER_BYTES = 64 << 20, WAIT_MS = 30_000;

/** Unverschlüsselt nur im eigenen Netz: dieser Rechner, private Adressen, Docker- und Tailnet-Namen. */
function isNear(host: string): boolean {
  if (isIP(host) === 4) return /^(?:127|10)\.|^192\.168\.|^172\.(?:1[6-9]|2\d|3[01])\.|^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host);
  if (host.startsWith("[")) return /^\[(?:::1\]|f[cd])/i.test(host);
  return !host.includes(".") || /\.(?:local|internal|lan|ts\.net)$/.test(host);
}
/** Die Adresse, wie sie jemand aus dem Browser kopiert: ohne `#/login`, ohne Schrägstrich am Ende. */
export function vaultURL(input: string | undefined, preset?: string): string {
  const given = input?.trim() || preset;
  if (!given) throw new SecretError("Enter the address of the vault.", 400, "url");
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `https://${given}`;
  const url = URL.canParse(full) ? new URL(full) : undefined;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new SecretError("Enter an address such as https://vault.example.com.", 400, "url");
  if (url.protocol === "http:" && !isNear(url.hostname)) throw new SecretError("Use https. Without it, anyone on the way could read your passwords.", 400, "url");
  return (url.origin + url.pathname).replace(/\/+$/, "");
}

export interface Ask { method?: string; headers?: Record<string, string>; json?: unknown; form?: Record<string, string>; /** So heißt der Tresor in Meldungen. */ at?: string }
export interface Answer { status: number; body: unknown }

/** Eine Anfrage an den Tresor. Umleitungen zählen als Fehler: die Anmeldung geht nur an die eingetragene Adresse. */
export async function ask(net: VaultNet, url: string, a: Ask = {}): Promise<Answer> {
  const host = new URL(url).host, signal = AbortSignal.any([AbortSignal.timeout(WAIT_MS), ...(net.signal ? [net.signal] : [])]);
  const body = a.form ? new URLSearchParams(a.form).toString() : a.json !== undefined ? JSON.stringify(a.json) : null;
  let res: Response;
  try {
    res = await net.fetch(url, { method: a.method ?? (body === null ? "GET" : "POST"), body, redirect: "manual", signal,
      headers: { Accept: "application/json", "Cache-Control": "no-store", ...(a.form ? { "Content-Type": "application/x-www-form-urlencoded" } : a.json !== undefined ? { "Content-Type": "application/json" } : {}), ...a.headers } });
  } catch (e) {
    const code = String((e as { cause?: { code?: unknown } }).cause?.code ?? "");
    throw new SecretError(/CERT|SELF_SIGNED|ISSUER/.test(code) ? `${host} uses a certificate that your Based server does not trust.` : `${host} could not be reached from your Based server.`, 502, "url");
  }
  if (res.status >= 300 && res.status < 400) throw new SecretError(`${host} redirects to another address. Enter that one instead.`, 502, "url");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (res.body) for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += c.byteLength) > ANSWER_BYTES) throw new SecretError(`${host} sent too much data.`, 502);
      chunks.push(c);
    }
  } catch (e) { throw e instanceof SecretError ? e : new SecretError(`${host} stopped answering.`, 502, "url"); }
  try { return { status: res.status, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined }; }
  catch { return { status: res.status, body: undefined }; }
}
/** Was der Tresor statt der Antwort sagte, ohne seinen Text weiterzugeben. */
export const unexpected = (url: string, status: number): SecretError => status === 429
  ? new SecretError(`${new URL(url).host} is limiting requests right now. Try again later.`, 429)
  : new SecretError(`${new URL(url).host} answered with an error (HTTP ${status}).`, 502, status === 404 ? "url" : undefined);

export type Dict = Record<string, unknown>;
export const dict = (v: unknown): Dict => (v && typeof v === "object" && !Array.isArray(v) ? v as Dict : {});
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown): string => (typeof v === "string" ? v : "");

const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
/** Wohin ein Eintrag gehört, aus den Adressen darin. Was keine ist (App-Kennungen, Muster), fällt weg. */
export function placesOf(addresses: readonly unknown[]): VaultPlace[] {
  const all = new Map<string, VaultPlace>();
  for (const raw of addresses) {
    const a = str(raw).trim(), scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(a)?.[1]?.toLowerCase();
    if (!a || scheme && !["https", "http", "ssh", "sftp"].includes(scheme)) continue;
    const ssh = scheme === "ssh" || scheme === "sftp", form = `https://${a.slice(scheme ? scheme.length + 3 : 0)}`;
    if (!URL.canParse(form)) continue;
    const url = new URL(form), host = url.hostname.toLowerCase();
    if (!HOST.test(host) || !host.includes(".") && !scheme) continue;
    const place: VaultPlace = { via: ssh ? "ssh" : "https", host, ...(url.port && scheme !== "http" ? { port: Number(url.port) } : {}) };
    all.set(JSON.stringify(place), place);
  }
  return [...all.values()].slice(0, 5);
}
/** Freie Felder eines Eintrags: Name und Adressen an den üblichen Schlüsseln erkennen. */
export function guess(data: Readonly<Record<string, string>>): { user?: string; places: VaultPlace[] } {
  const at = (names: RegExp) => Object.entries(data).filter(([k]) => names.test(k)).map(([, v]) => v);
  const user = at(/^(?:user|username|user_name|login)$/i)[0];
  return { ...(user ? { user } : {}), places: placesOf(at(/^(?:url|uri|host|hostname|server|website|endpoint|base_url)$/i)) };
}
/** Nur was als Zugang taugt; ein Eintrag ganz ohne geschützte Felder zeigt seine Textfelder. */
export function useful(fields: EntryField[]): EntryField[] {
  const filled = fields.filter((f) => f.value), hidden = filled.filter((f) => f.hidden);
  return hidden.length ? hidden : filled;
}
