// BSD-217: Notion-REST-Client (Port von Swift `NotionClient`): API-Version 2026-03-11, ~3 Anfragen/s, Wiederholen bei
// 429/5xx (Retry-After), Seitenweise lesen. Plattformneutral: das HTTP liefert `NotionTransport` (Tauri-HTTP in der
// Desktop-App, fetch im Test). Das Token geht nur in den Authorization-Header, nie in Meldungen oder Berichte.
import type { JSONValue } from "../../json.js";
import { notionIDInName, notionUUID } from "../importids.js";

export interface NotionResponse { status: number; headers: Record<string, string>; body: Uint8Array }

/** HTTP-Schicht (austauschbar). `url` ist absolut; Header-Namen der Antwort klein. */
export interface NotionTransport {
  send(method: string, url: string, headers: Record<string, string>, body: string | undefined, signal?: AbortSignal): Promise<NotionResponse>;
}

/** Transport über `fetch` (Browser/Node; in der Desktop-App ersetzt die Hülle `fetch`, damit kein CORS greift). */
export function fetchTransport(f: typeof fetch = (...a) => fetch(...a)): NotionTransport {
  return {
    async send(method, url, headers, body, signal) {
      const init: RequestInit = { method, headers };
      if (body !== undefined) init.body = body;
      if (signal) init.signal = signal;
      const r = await f(url, init);
      const h: Record<string, string> = {};
      r.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
      return { status: r.status, headers: h, body: new Uint8Array(await r.arrayBuffer()) };
    },
  };
}

export type NotionAPIErrorKind = "unauthorized" | "notFound" | "restricted" | "http" | "cancelled";

export class NotionAPIError extends Error {
  constructor(readonly kind: NotionAPIErrorKind, readonly detail: string, readonly status = 0) {
    super(NotionAPIError.describe(kind, detail, status));
    this.name = "NotionAPIError";
  }
  static describe(kind: NotionAPIErrorKind, m: string, status: number): string {
    switch (kind) {
      case "unauthorized": return `Notion rejected the integration token. ${m}`;
      case "notFound": return `Not found or not shared with the integration: ${m}`;
      case "restricted": return `The integration lacks access: ${m}`;
      case "http": return `Notion API error ${status}: ${m}`;
      case "cancelled": return "The import was cancelled.";
    }
  }
}

const utf8 = new TextDecoder();
const parse = (b: Uint8Array): JSONValue | undefined => {
  try { return JSON.parse(utf8.decode(b)) as JSONValue; } catch { return undefined; }
};
type Obj = { [k: string]: JSONValue };
const obj = (v: JSONValue | undefined): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? v : undefined);
const str = (v: JSONValue | undefined): string | undefined => (typeof v === "string" ? v : undefined);

/** Notion hat „200“ gemeldet, die Antwort ist aber nicht zu gebrauchen. Nie als „leer“ behandeln: dann fehlte etwas still. */
export const unreadableAnswer = (what: string) => new NotionAPIError("http", `unreadable answer (${what})`, 200);

/**
 * Cursor der nächsten Seite oder `undefined` am Ende. Sagt Notion „es gibt mehr“, ohne zu sagen wo (oder nennt es einen
 * Cursor zum zweiten Mal), ist die Liste unvollständig: Fehler statt eines stillen Endes oder einer Endlosschleife.
 */
export function nextCursor(r: Obj, seen: Set<string>, what: string): string | undefined {
  const cursor = str(r.next_cursor);
  if (r.has_more !== true && !(r.has_more === undefined && cursor)) return undefined;
  if (!cursor || seen.has(cursor)) throw unreadableAnswer(`${what}: more results without a usable cursor`);
  seen.add(cursor);
  return cursor;
}

export interface NotionClientOptions {
  baseURL?: string;
  /** 0 = ohne Drossel (Tests). */
  requestsPerSecond?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

const defaultSleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (ms <= 0) { resolve(); return; }
  const t = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); reject(new NotionAPIError("cancelled", "")); }, { once: true });
});

export class NotionClient {
  static readonly version = "2026-03-11";
  readonly baseURL: string;
  private readonly token: string;
  private readonly minInterval: number;
  private nextSlot = 0;
  /** Bis dahin hat Notion um Ruhe gebeten (429). Rückt nur nach hinten und gilt für alle Anfragen dieses Clients. */
  private pausedUntil = 0;
  requestCount = 0;
  /** Listen, die Notion an seiner Obergrenze abgebrochen hat, ohne dass sich der Rest holen lässt. */
  readonly capped = new Set<string>();
  /** Letzte fehlgeschlagene Anfrage („HTTP 404 [GET /v1/pages/…]: …“) für den Bericht. */
  lastFailure: string | undefined;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly signal: AbortSignal | undefined;

  constructor(token: string, readonly transport: NotionTransport, o: NotionClientOptions = {}) {
    this.token = token.trim();
    this.baseURL = (o.baseURL ?? "https://api.notion.com/v1").replace(/\/+$/, "");
    const rps = o.requestsPerSecond ?? 3;
    this.minInterval = rps > 0 ? 1000 / rps : 0;
    this.sleep = o.sleep ?? defaultSleep;
    this.signal = o.signal;
  }

  private async waitForSlot(): Promise<void> {
    for (;;) {
      const now = Date.now();
      const slot = Math.max(now, this.nextSlot, this.pausedUntil);
      this.nextSlot = slot + this.minInterval;
      if (slot > now) await this.sleep(slot - now, this.signal);
      if (this.signal?.aborted) throw new NotionAPIError("cancelled", "");
      // Kam während des Wartens eine Pause dazu, liegt der reservierte Platz darin: hinter ihr neu anstellen.
      if (slot >= this.pausedUntil) return;
    }
  }

  url(path: string, query: Record<string, string> = {}): string {
    const keys = Object.keys(query).sort();
    const q = keys.map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k]!)}`).join("&");
    return `${this.baseURL}/${path}${q ? "?" + q : ""}`;
  }

  async request(method: string, path: string, query: Record<string, string> = {}, body?: JSONValue): Promise<JSONValue> {
    const headers = { Authorization: `Bearer ${this.token}`, "Notion-Version": NotionClient.version, "Content-Type": "application/json" };
    const data = body === undefined ? undefined : JSON.stringify(body);
    let attempt = 0;
    for (;;) {
      await this.waitForSlot();
      this.requestCount++;
      let r: NotionResponse;
      try {
        r = await this.transport.send(method, this.url(path, query), headers, data, this.signal);
      } catch (e) {
        if (this.signal?.aborted || (e instanceof Error && e.name === "AbortError")) throw new NotionAPIError("cancelled", "");
        attempt++;
        if (attempt > 3) throw e;
        await this.sleep(2 ** attempt * 500, this.signal);
        continue;
      }
      if (r.status >= 200 && r.status < 300) {
        const v = parse(r.body);
        if (obj(v) !== undefined) return v!;
        if (method === "DELETE") return null;
        // Abgeschnitten oder leer: noch einmal fragen, dann aufgeben – nie als leeres Ergebnis durchgehen lassen.
        attempt++;
        if (attempt > 3) throw unreadableAnswer(`${method} /v1/${path}`);
        await this.sleep(2 ** attempt * 500, this.signal);
        continue;
      }
      const err = obj(parse(r.body));
      const message = str(err?.message) ?? utf8.decode(r.body.slice(0, 300));
      const code = str(err?.code) ?? "";
      if (r.status === 429 || code === "rate_limited" || (r.status >= 500 && r.status < 600)) {
        attempt++;
        if (attempt > 6) throw new NotionAPIError("http", message, r.status);
        const ra = Number(r.headers["retry-after"]);
        const asked = Number.isFinite(ra) && r.headers["retry-after"] !== undefined && r.headers["retry-after"] !== "";
        const wait = (asked ? ra : Math.min(30, 2 ** attempt * 0.5)) * 1000;
        // Ratenlimit (oder eine ausdrückliche Bitte): alle warten. Ein einzelner Serverfehler bremst nur diese Anfrage.
        if (asked || r.status < 500) this.pausedUntil = Math.max(this.pausedUntil, Date.now() + wait);
        else await this.sleep(wait, this.signal);
        continue;
      }
      const qk = Object.keys(query).sort();
      const where = ` [${method} /v1/${path}${qk.length ? "?" + qk.join("&") : ""}${code ? ", " + code : ""}]`;
      this.lastFailure = `HTTP ${r.status}${where}: ${message}`;
      switch (r.status) {
        case 401: throw new NotionAPIError("unauthorized", message, 401);
        case 404: throw new NotionAPIError("notFound", message + where, 404);
        case 403: throw new NotionAPIError("restricted", message + where, 403);
        default: throw new NotionAPIError("http", message + where, r.status);
      }
    }
  }

  get(path: string, query: Record<string, string> = {}) { return this.request("GET", path, query); }
  post(path: string, body: JSONValue) { return this.request("POST", path, {}, body); }

  /** Alle Seiten einer Liste. `capped`: Notion hat an seiner Obergrenze (10.000 je Abfrage) aufgehört, obwohl mehr da ist. */
  private async collect(what: string, read: (cursor: string | undefined) => Promise<JSONValue>, limit = Infinity): Promise<{ results: JSONValue[]; capped: boolean }> {
    const results: JSONValue[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    let capped = false;
    do {
      const r = obj(await read(cursor));
      if (r === undefined || !Array.isArray(r.results)) throw unreadableAnswer(`${what}: no results`);
      for (const x of r.results) results.push(x);
      if (str(obj(r.request_status)?.type) === "incomplete") capped = true;
      cursor = nextCursor(r, seen, what);
    } while (cursor !== undefined && results.length < limit);
    return { results, capped };
  }

  /** Alle `results` eines seitenweisen GET-Endpunkts. */
  async paginateGet(path: string, query: Record<string, string> = {}, limit = Infinity): Promise<JSONValue[]> {
    const r = await this.collect(path, (c) => this.get(path, { ...query, page_size: "100", ...(c ? { start_cursor: c } : {}) }), limit);
    if (r.capped) this.capped.add(path);
    return r.results;
  }

  /** Offene Kommentare einer Seite oder eines Blocks, älteste zuerst. Braucht das Recht „Read comments“ (sonst 403). */
  async comments(blockID: string): Promise<JSONValue[]> {
    return (await this.collect("comments", (c) => this.get("comments", { block_id: blockID, page_size: "100", ...(c ? { start_cursor: c } : {}) }))).results;
  }

  /** Vorlagen einer Datenquelle, die die Verbindung sehen darf. Die Liste heißt hier `templates`, nicht `results`. */
  async templates(dataSource: string): Promise<JSONValue[]> {
    const path = `data_sources/${dataSource}/templates`;
    const { results } = await this.collect(path, async (c) => {
      const r = obj(await this.get(path, { page_size: "100", ...(c ? { start_cursor: c } : {}) }));
      return r === undefined ? null : { ...r, results: r.templates ?? null };
    });
    return results;
  }

  /** Alle `results` eines seitenweisen POST-Endpunkts (Query, Suche). */
  async paginatePost(path: string, body: Obj = {}, limit = Infinity): Promise<JSONValue[]> {
    const r = await this.collect(path, (c) => this.post(path, { ...body, page_size: 100, ...(c ? { start_cursor: c } : {}) }), limit);
    if (r.capped) this.capped.add(path);
    return r.results;
  }

  /**
   * Alle Zeilen einer Datenquelle. Notion liefert je Abfrage höchstens 10.000 und meldet danach `has_more: false`; der Rest
   * kommt in Fenstern nach Erstellzeit (Notions eigener Rat). Die Reihenfolge der ersten Abfrage bleibt vorn.
   */
  async queryRows(dataSource: string, filter?: JSONValue): Promise<JSONValue[]> {
    const path = `data_sources/${dataSource}/query`;
    const ask = (body: Obj) => this.collect(path, (c) => this.post(path, { ...body, page_size: 100, ...(c ? { start_cursor: c } : {}) }));
    const first = await ask(filter === undefined ? {} : { filter });
    if (!first.capped) return first.results;
    const rows = new Map<string, JSONValue>();
    const add = (list: JSONValue[]) => { for (const x of list) { const id = str(obj(x)?.id); if (id !== undefined && !rows.has(id)) rows.set(id, x); } };
    add(first.results);
    let from: string | undefined;
    for (;;) {
      const window: JSONValue | undefined = from === undefined ? undefined : { timestamp: "created_time", created_time: { on_or_after: from } };
      const both = [filter, window].filter((x): x is JSONValue => x !== undefined);
      const part = await ask({ ...(both.length === 0 ? {} : { filter: both.length === 1 ? both[0]! : { and: both } }), sorts: [{ timestamp: "created_time", direction: "ascending" }] });
      add(part.results);
      if (!part.capped) return [...rows.values()];
      const last = str(obj(part.results[part.results.length - 1])?.created_time);
      if (last === undefined || last === from) throw unreadableAnswer(`${path}: more rows than Notion returns for one point in time`);
      from = last;
    }
  }

  /** Seiten-IDs einer Ansicht in ihrer Reihenfolge (Views-API: Abfrage anlegen, durchblättern, löschen). */
  async viewOrder(viewID: string): Promise<string[]> {
    let qid: string | undefined;
    const path = `views/${viewID}/queries`;
    try {
      const { results } = await this.collect(path, async (cursor) => {
        if (cursor !== undefined && qid !== undefined) return this.get(`${path}/${qid}`, { start_cursor: cursor, page_size: "100" });
        const r = await this.post(path, { page_size: 100 });
        qid = str(obj(r)?.id);
        return r;
      });
      return results.flatMap((x) => { const id = str(obj(x)?.id); return id ? [id] : []; });
    } finally {
      if (qid !== undefined) await this.request("DELETE", `${path}/${qid}`).catch(() => undefined);
    }
  }

  /** Eine von Notion gehostete Datei (signierte URL, ohne Auth-Header). */
  async download(url: string, name?: string): Promise<{ name: string; data: Uint8Array }> {
    let attempt = 0;
    for (;;) {
      const r = await this.transport.send("GET", url, {}, undefined, this.signal);
      if (r.status >= 200 && r.status < 300) {
        const last = decodeURIComponent((url.split(/[?#]/)[0] ?? "").split("/").pop() ?? "") || "file";
        const base = (name ?? last).replaceAll("/", "-");
        return { name: base === "" ? "file" : base, data: r.body };
      }
      attempt++;
      if (attempt > 2 || (r.status >= 400 && r.status < 500)) throw new NotionAPIError("http", `download ${(url.split(/[?#]/)[0] ?? "").split("/").pop() ?? ""}`, r.status);
      await this.sleep(800, this.signal);
    }
  }
}

/** Link auf eine Notion-Adresse (notion.so, notion.site, app.notion.com, auch eigene Unterdomänen). */
export function isNotionHost(href: string): boolean {
  let host: string;
  try { host = new URL(href).hostname.toLowerCase(); } catch { return false; }
  return ["notion.so", "notion.site", "notion.com"].some((d) => host === d || host.endsWith("." + d));
}

/** Erste Pfadteile, hinter denen bei Notion Dateien und Bilder liegen, keine Seiten. */
const FILE_PATHS = new Set(["f", "image", "signed", "icons", "images", "static", "api"]);

/**
 * Seite oder Datenbank, auf die ein Link im Inhalt zeigt. Strenger als `notionTarget`: Dateien (file.notion.so, signierte
 * Bild- und Icon-Pfade) tragen auch IDs, sind aber keine Seiten. Die ID muss den letzten Pfadteil abschließen.
 */
export function notionPageLink(href: string): string | undefined {
  let u: URL;
  try { u = new URL(href, "https://www.notion.so"); } catch { return undefined; }
  if (!/^https?:$/.test(u.protocol) || !isNotionHost(u.href)) return undefined;
  if (/^(file|files|img|images|api|s3[^.]*)\./.test(u.hostname.toLowerCase())) return undefined;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length > 1 && FILE_PATHS.has(parts[0]!.toLowerCase())) return undefined;
  const peek = u.searchParams.get("p");
  const id = peek === null ? undefined : notionUUID(peek);
  if (id !== undefined) return id;
  const last = parts[parts.length - 1] ?? "";
  return /(^|[^0-9a-f])([0-9a-f]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(last) ? notionIDInName(last) : undefined;
}

/** Block, auf den ein Notion-Link springt („#<Block-ID>“), als Anker eines Based-Links; Blöcke behalten beim Import ihre ID. */
export function notionAnchor(href: string): string {
  const i = href.indexOf("#");
  const id = i < 0 ? undefined : notionUUID(href.slice(i + 1));
  return id === undefined ? "" : "#" + id;
}

/** Was importiert wird: Link oder ID einer Seite/Datenbank (notion.so, notion.site, app.notion.com). */
export function notionTarget(raw: string): string | undefined {
  const s = raw.trim();
  if (s === "") return undefined;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    let u: URL;
    try { u = new URL(s); } catch { return undefined; }
    const p = u.searchParams.get("p");
    if (p) { const id = notionUUID(p); if (id) return id; }
    return notionIDInName(u.pathname);
  }
  return notionUUID(s) ?? notionIDInName(s);
}

/** Mehrere Ziele aus freiem Text (Zeilen, Leerzeichen, Kommas); doppelte fallen weg. */
export function parseNotionTargets(text: string): string[] {
  const seen = new Set<string>();
  return text.split(/[\n ,\t]+/).flatMap((x) => { const id = notionTarget(x); return id && !seen.has(id) ? (seen.add(id), [id]) : []; });
}
