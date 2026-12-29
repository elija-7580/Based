// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Websuche und Seiten lesen für den Chat und Deep Research (14. 12. 2026, nach Odysseus' services/search,
// github.com/odysseus-dev/odysseus, AGPL-3.0-or-later – nachgebaut). Browser dürfen fremde Seiten nicht lesen, also
// läuft das hier. Suchanbieter nach Umgebung: BASED_SEARXNG_URL (eigene SearXNG-Instanz), BASED_BRAVE_API_KEY,
// BASED_TAVILY_API_KEY; ohne: DuckDuckGo-HTML (ohne Schlüssel, kann gedrosselt werden).
//
// Schutz (wie Odysseus' outbound_fetch): nur http(s), keine Adressen im eigenen Netz (Loopback, privat, Link-Local,
// Tailnet/CGNAT, ULA) – geprüft beim Verbinden (eigene DNS-Auflösung, die Verbindung nimmt genau diese Adresse) und
// bei jeder Weiterleitung; höchstens 5 Weiterleitungen, 3 MB, 20 s.
//
// Routen (nur Besitzer): GET /web/v1/status, POST /web/v1/search {query, limit}, POST /web/v1/fetch {url}.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { z } from "zod";
import { htmlToText, parseDuckDuckGoHTML, parseSearchJSON, WEB_SEARCH_MAX, type WebApi, type WebHit, type WebPage } from "@based/brain/research";
import { pdf } from "./pdf.js";
import { error, json, type Router } from "./router.js";

const UA = "Mozilla/5.0 (compatible; BasedResearch/1.0; +https://basednotes.app)";
const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const TOTAL_MS = 60_000;
const MAX_REDIRECTS = 5;
/** So viel Text hält der Server je Seite (der Rest wird abgeschnitten). */
const MAX_TEXT = 200_000;

export class WebError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

// MARK: Adressen im eigenen Netz

function v4(addr: string): number[] | undefined {
  const p = addr.split(".").map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? p : undefined;
}

/** Adresse im eigenen oder einem nicht öffentlichen Netz? (Auch IPv4 in IPv6 verpackt.) */
export function isPrivateAddress(addr: string): boolean {
  const a = addr.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  const p = v4(mapped ? mapped[1]! : a);
  if (p) {
    const [x, y] = p as [number, number];
    return x === 0 || x === 10 || x === 127 || x >= 224 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) ||
      (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || (x === 192 && y === 0 && p[2] === 0) || (x === 198 && (y === 18 || y === 19));
  }
  if (isIP(a) !== 6) return true;
  if (a === "::" || a === "::1") return true;
  if (/^::ffff:[0-9a-f]+:[0-9a-f]+$/.test(a)) {
    const [hi, lo] = a.slice(7).split(":").map((h) => parseInt(h, 16)) as [number, number];
    return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const first = parseInt(a.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00 || a.startsWith("2001:db8:") ||
    // Öffentlich vergeben ist nur 2000::/3; 2002::/16 (6to4) verpackt eine IPv4-Adresse.
    (first & 0xe000) !== 0x2000 || first === 0x2002;
}

/** DNS-Auflösung, die Adressen im eigenen Netz ablehnt; die Verbindung nimmt die geprüfte Adresse. */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    const list = addresses as unknown as LookupAddress[] | undefined;
    if (err || !list?.length) return (callback as (e: Error | null, a: string, f: number) => void)(err ?? new Error("host not found"), "", 4);
    if (list.some((x) => isPrivateAddress(x.address))) return (callback as (e: Error | null, a: string, f: number) => void)(new WebError("This address is in a private network; Based only reads public web pages.", 400), "", 4);
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    (callback as (e: null, a: string, f: number) => void)(null, list[0]!.address, list[0]!.family);
  });
};

export interface WebResearchOptions {
  /** Nur Tests: Adressen im eigenen Netz und http erlauben. */
  allowPrivate?: boolean;
  /** Suchanbieter (Standard: aus der Umgebung). */
  env?: Record<string, string | undefined>;
  /** Für die Anfragen an Suchanbieter (Tests). */
  fetch?: typeof fetch;
}

interface Raw { url: string; status: number; contentType: string; body: Buffer; /** Zu groß oder unterwegs abgebrochen: `body` ist nur der Anfang. */ truncated?: boolean }

function decoded(res: IncomingMessage): NodeJS.ReadableStream {
  const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
  if (enc === "gzip" || enc === "x-gzip") return res.pipe(createGunzip());
  if (enc === "deflate") return res.pipe(createInflate());
  if (enc === "br") return res.pipe(createBrotliDecompress());
  return res;
}

const tooLate = () => new WebError("The page took too long to answer.", 504);

/** Eine Adresse holen: geschützt, mit Weiterleitungen, gedeckelt. */
/**
 * `httpsOnly`: jede Adresse der Kette muss https sein, auch jede Umleitung (geprüft vor dem Sprung).
 * `noRedirects`: eine Umleitung ist die Antwort, ihr wird nicht gefolgt.
 */
export async function guardedGet(url: string, o: { allowPrivate?: boolean; signal?: AbortSignal; httpsOnly?: boolean; noRedirects?: boolean; totalMs?: number } = {}): Promise<Raw> {
  // Für die ganze Kette samt Kopfzeilen und Inhalt; `timeout` je Anfrage zählt nur Stille.
  const stop = new AbortController(), state = { late: false };
  const timer = setTimeout(() => { state.late = true; stop.abort(); }, o.totalMs ?? TOTAL_MS);
  const cancel = () => stop.abort();
  if (o.signal?.aborted) cancel();
  o.signal?.addEventListener("abort", cancel, { once: true });
  try { return await follow(url, o, stop.signal, () => state.late); } finally { clearTimeout(timer); o.signal?.removeEventListener("abort", cancel); }
}

async function follow(url: string, o: { allowPrivate?: boolean; httpsOnly?: boolean; noRedirects?: boolean }, signal: AbortSignal, late: () => boolean): Promise<Raw> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let u: URL;
    try { u = new URL(current); } catch { throw new WebError("That is not a valid web address.", 400); }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new WebError("Only http and https addresses can be read.", 400);
    if (o.httpsOnly && u.protocol !== "https:") throw new WebError("Only https addresses are read here.", 400);
    if (u.username || u.password) throw new WebError("Addresses with a user name or password are not read.", 400);
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (!o.allowPrivate && (isIP(host) ? isPrivateAddress(host) : /(^|\.)(localhost|local|internal|ts\.net|home\.arpa)$/i.test(host))) throw new WebError("This address is in a private network; Based only reads public web pages.", 400);
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(u, {
        method: "GET",
        headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5", "Accept-Encoding": "gzip, deflate, br", "Accept-Language": "en,de;q=0.8" },
        timeout: TIMEOUT_MS,
        ...(o.allowPrivate ? {} : { lookup: publicLookup }),
        signal,
      }, resolve);
      req.on("timeout", () => req.destroy(new WebError("The page took too long to answer.", 504)));
      req.on("error", (e) => reject(late() ? tooLate() : e));
      req.end();
    });
    res.on("error", () => undefined);
    const status = res.statusCode ?? 0;
    if (!o.noRedirects && status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      current = new URL(res.headers.location, u).href;
      continue;
    }
    const chunks: Buffer[] = [];
    let size = 0, truncated = false;
    const stream = decoded(res);
    try {
      await new Promise<void>((resolve, reject) => {
        const cut = () => { if (signal.aborted) { reject(late() ? tooLate() : new Error("aborted")); return; } truncated = true; resolve(); };
        stream.on("data", (c: Buffer) => {
          size += c.length;
          chunks.push(c);
          if (size > MAX_BYTES) cut();
        });
        stream.on("end", () => resolve());
        // Mitten in einer gepackten Antwort abgebrochen: der Entpacker meldet dasselbe wie die Verbindung.
        stream.on("error", (e) => (res.complete ? reject(e) : cut()));
        res.on("aborted", cut);
      });
    } finally {
      // Auch der Entpacker hört auf: er arbeitete sonst weiter ab, was schon angekommen ist.
      res.destroy();
      if (stream !== res) (stream as Transform).destroy();
    }
    return { url: u.href, status, contentType: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks).subarray(0, MAX_BYTES), ...(truncated ? { truncated } : {}) };
  }
  throw new WebError("Too many redirects.", 422);
}

async function pdfText(bytes: Buffer): Promise<{ title: string; text: string }> {
  const r = await pdf(bytes, { read: "text", from: 1, pages: 60, characters: MAX_TEXT });
  return { title: r.title, text: r.text.map((p) => p.map((i) => i.str + (i.eol ? "\n" : " ")).join("").replace(/[ \t]+/g, " ").trim()).join("\n\n") };
}

/** Seite oder PDF als Text. */
export async function readPage(url: string, o: { allowPrivate?: boolean; signal?: AbortSignal } = {}): Promise<WebPage> {
  const raw = await guardedGet(url, o);
  if (raw.status >= 400) throw new WebError(`The page answered with HTTP ${raw.status}.`, 422);
  const type = raw.contentType.toLowerCase();
  const isPDF = type.includes("application/pdf") || raw.body.subarray(0, 5).toString("latin1") === "%PDF-";
  let title = "", text = "";
  if (isPDF) ({ title, text } = await pdfText(raw.body).catch(() => ({ title: "", text: "" })));
  else if (type.includes("html") || type === "" || type.includes("xml")) ({ title, text } = htmlToText(raw.body.toString(charset(type, raw.body))));
  else if (type.startsWith("text/") || type.includes("json")) text = raw.body.toString("utf8");
  else throw new WebError(`This file type (${type.split(";")[0]}) has no readable text.`, 415);
  return { url: raw.url, title, text: text.slice(0, MAX_TEXT), ...(raw.truncated || text.length > MAX_TEXT ? { truncated: true } : {}), contentType: isPDF ? "application/pdf" : type.split(";")[0] || "text/html" };
}

function charset(type: string, body: Buffer): BufferEncoding {
  const m = /charset=([\w-]+)/i.exec(type) ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"));
  return m && /^(iso-8859-1|latin1|windows-1252)$/i.test(m[1]!) ? "latin1" : "utf8";
}

// MARK: Suche

export type SearchProvider = "searxng" | "brave" | "tavily" | "duckduckgo";

export function searchProvider(env: Record<string, string | undefined>): SearchProvider {
  if (env.BASED_SEARXNG_URL) return "searxng";
  if (env.BASED_BRAVE_API_KEY) return "brave";
  if (env.BASED_TAVILY_API_KEY) return "tavily";
  return "duckduckgo";
}

export function webApi(o: WebResearchOptions = {}): WebApi & { provider(): SearchProvider } {
  const env = o.env ?? process.env;
  const get = o.fetch ?? fetch;
  const timed = (signal?: AbortSignal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000));
  return {
    provider: () => searchProvider(env),
    async search(query, limit, signal): Promise<WebHit[]> {
      const n = Math.max(1, Math.min(WEB_SEARCH_MAX, limit));
      const provider = searchProvider(env);
      let res: Response;
      if (provider === "searxng") {
        res = await get(`${env.BASED_SEARXNG_URL!.replace(/\/+$/, "")}/search?format=json&q=${encodeURIComponent(query)}`, { headers: { Accept: "application/json", "User-Agent": UA }, signal: timed(signal) });
      } else if (provider === "brave") {
        res = await get(`https://api.search.brave.com/res/v1/web/search?count=${n}&q=${encodeURIComponent(query)}`, { headers: { Accept: "application/json", "X-Subscription-Token": env.BASED_BRAVE_API_KEY! }, signal: timed(signal) });
      } else if (provider === "tavily") {
        res = await get("https://api.tavily.com/search", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.BASED_TAVILY_API_KEY!}` }, body: JSON.stringify({ query, max_results: n }), signal: timed(signal) });
      } else {
        res = await get("https://html.duckduckgo.com/html/", { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", Accept: "text/html" }, body: new URLSearchParams({ q: query }).toString(), signal: timed(signal) });
      }
      if (!res.ok) throw new WebError(res.status === 429 || res.status === 202 ? "The search engine is rate-limiting this server. Try again in a minute, or set up SearXNG, Brave or Tavily (docs/web-research.md)." : `The search engine answered with HTTP ${res.status}.`, 502);
      if (provider === "duckduckgo") {
        const html = await res.text();
        const hits = parseDuckDuckGoHTML(html, n);
        if (!hits.length && /anomaly|captcha|challenge/i.test(html)) throw new WebError("DuckDuckGo is blocking searches from this server. Set up SearXNG, Brave or Tavily (docs/web-research.md).", 502);
        return hits;
      }
      return parseSearchJSON(provider, await res.json(), n);
    },
    fetch: (url, signal) => readPage(url, { ...(o.allowPrivate ? { allowPrivate: true } : {}), ...(signal ? { signal } : {}) }),
  };
}

// MARK: Routen

const searchInput = z.object({ query: z.string().trim().min(1).max(400), limit: z.number().int().min(1).max(WEB_SEARCH_MAX).optional() });
const fetchInput = z.object({ url: z.string().trim().min(8).max(4000) });

function parse<T>(schema: z.ZodType<T>, body: Buffer): { ok: true; value: T } | { ok: false; message: string } {
  let raw: unknown;
  try { raw = JSON.parse(body.toString("utf8")); } catch { return { ok: false, message: "JSON body expected" }; }
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  const i = r.error.issues[0];
  return { ok: false, message: `${i?.path.join(".") || "body"}: ${i?.message ?? "invalid"}` };
}

const fail = (e: unknown, fallback: number) => error(e instanceof WebError ? e.message : `The web could not be reached: ${e instanceof Error ? e.message : String(e)}`, e instanceof WebError ? e.status : fallback);

export function registerWebRoutes(router: Router, api: ReturnType<typeof webApi>) {
  router.add("GET", "/web/v1/status", async () => json({ search: api.provider() }));
  router.add("POST", "/web/v1/search", async ({ body }) => {
    const p = parse(searchInput, body);
    if (!p.ok) return error(p.message, 400);
    try { return json({ results: await api.search(p.value.query, p.value.limit ?? 6) }); } catch (e) { return fail(e, 502); }
  });
  router.add("POST", "/web/v1/fetch", async ({ body }) => {
    const p = parse(fetchInput, body);
    if (!p.ok) return error(p.message, 400);
    try { return json(await api.fetch(p.value.url)); } catch (e) { return fail(e, 502); }
  });
}
