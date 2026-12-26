// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Weg zu Notion: nur lesen, geduldig bei Aussetzern. Zwei Schichten, die äußere ist der Riegel:
//   readOnlyTransport – lässt genau die Anfragen durch, die der Import zum Lesen braucht; alles andere geht nie hinaus.
//   patientTransport  – Zeitlimit und Wiederholen, damit ein kurzer Netzausfall nicht eine Stunde Struktur kostet.
import type { NotionResponse, NotionTransport } from "@based/core";

export const NOTION_API = "https://api.notion.com/v1";

/** Eine Anfrage, die in Notion etwas ändern könnte. Sie wurde nicht gesendet. */
export class ReadOnlyViolation extends Error {
  constructor(what: string) {
    super(`Blocked: ${what} is not a read request to Notion. Nothing was sent.`);
    this.name = "ReadOnlyViolation";
  }
}

/** Basisadresse der API. Eine andere als Notions ist nur auf diesem Rechner erlaubt (Tests) – sonst ginge das Token dorthin. */
export function apiBase(override: string | undefined): string {
  if (!override) return NOTION_API;
  const u = new URL(override);
  if (!isLocal(u)) throw new Error("The test API address must be on this computer (http://127.0.0.1).");
  return override.replace(/\/+$/, "");
}
const isLocal = (u: URL) => u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);

const ID = "[0-9A-Za-z_-]+";
const SEARCH = /^\/search$/;
const QUERY = new RegExp(`^/data_sources/${ID}/query$`);
const VIEW_QUERY = new RegExp(`^/views/(${ID})/queries$`);
const VIEW_QUERY_ITEM = new RegExp(`^/views/(${ID})/queries/(${ID})$`);

/**
 * Lässt durch: GET auf die API; POST `search`, `data_sources/{id}/query`; das Anlegen einer Ansichtsabfrage und das
 * Löschen genau der Abfragen, die dieser Lauf angelegt hat (`NotionClient.viewOrder`); GET auf Dateien ohne Token.
 * Alles andere wird abgelehnt, bevor es das Netz erreicht, und in `violations` vermerkt.
 */
export function readOnlyTransport(inner: NotionTransport, base = NOTION_API): NotionTransport & { violations: string[] } {
  const api = new URL(base);
  const prefix = api.pathname.replace(/\/+$/, "");
  const created = new Set<string>();
  const violations: string[] = [];
  const refuse = (what: string): never => { violations.push(what); throw new ReadOnlyViolation(what); };
  return {
    violations,
    async send(method, url, headers, body, signal) {
      const u = new URL(url);
      const isAPI = u.origin === api.origin && (u.pathname === prefix || u.pathname.startsWith(prefix + "/"));
      if (!isAPI) {
        const what = `${method} ${u.origin}`;
        if (method !== "GET" || body !== undefined) refuse(what);
        if (u.hostname === "api.notion.com" || (u.protocol !== "https:" && !(isLocal(u) && isLocal(api)))) refuse(what);
        if (Object.keys(headers).some((h) => /^(authorization|cookie)$/i.test(h))) refuse(`${what} with credentials`);
        return inner.send(method, url, headers, body, signal);
      }
      const path = u.pathname.slice(prefix.length);
      if (method === "GET" && body === undefined) return inner.send(method, url, headers, body, signal);
      if (method === "POST" && u.search === "") {
        if (SEARCH.test(path) || QUERY.test(path)) return inner.send(method, url, headers, body, signal);
        const view = VIEW_QUERY.exec(path)?.[1];
        if (view !== undefined) {
          const r = await inner.send(method, url, headers, body, signal);
          const id = queryID(r);
          if (id !== undefined) created.add(view + "/" + id);
          return r;
        }
      }
      if (method === "DELETE" && body === undefined && u.search === "") {
        const m = VIEW_QUERY_ITEM.exec(path);
        if (m && created.has(m[1] + "/" + m[2])) return inner.send(method, url, headers, body, signal);
      }
      return refuse(`${method} ${path.replaceAll(/[0-9a-f-]{32,}/gi, "…")}`);
    },
  };
}

function queryID(r: NotionResponse): string | undefined {
  if (r.status < 200 || r.status >= 300) return undefined;
  try { const id = (JSON.parse(new TextDecoder().decode(r.body)) as { id?: unknown }).id; return typeof id === "string" ? id : undefined; } catch { return undefined; }
}

const REQUEST_TIMEOUT_MS = 90_000;
const DOWNLOAD_TIMEOUT_MS = 600_000;

/** `fetch` mit Zeitlimit. API-Anfragen folgen keiner Weiterleitung (das Token bliebe sonst nicht bei Notion). */
export function nodeTransport(base = NOTION_API, maxDownloadBytes = Infinity, f: typeof fetch = fetch): NotionTransport {
  return {
    async send(method, url, headers, body, signal) {
      const isAPI = url.startsWith(base + "/");
      const limit = AbortSignal.timeout(isAPI ? REQUEST_TIMEOUT_MS : DOWNLOAD_TIMEOUT_MS);
      const r = await f(url, { method, headers, redirect: isAPI ? "error" : "follow", signal: signal ? AbortSignal.any([signal, limit]) : limit, ...(body !== undefined ? { body } : {}) });
      const h: Record<string, string> = {};
      r.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
      // Zu große Dateien nimmt Based ohnehin nicht an: gar nicht erst laden.
      if (!isAPI && Number(h["content-length"] ?? 0) > maxDownloadBytes) {
        await r.body?.cancel();
        return { status: 413, headers: h, body: new Uint8Array(0) };
      }
      return { status: r.status, headers: h, body: new Uint8Array(await r.arrayBuffer()) };
    },
  };
}

const API_WAITS = [2, 5, 10, 30, 60, 60, 60, 120, 120];
const API_BUSY_WAITS = [5, 15, 30, 60];
const FILE_WAITS = [2, 5, 10, 30];

export interface PatientOptions { sleep?: (ms: number, signal?: AbortSignal) => Promise<void>; onWait?: (seconds: number, why: string) => void }

/**
 * Wiederholt bei Netzfehlern (rund acht Minuten) und bei 5xx, bevor der Client aufgibt und der Lauf abbricht. Alle
 * erlaubten Anfragen lassen sich gefahrlos wiederholen. Eine Datei, die auch dann nicht kommt, gilt als fehlend (424)
 * und hält den Import nicht auf; ist das Netz ganz weg, scheitert die nächste API-Anfrage.
 */
export function patientTransport(inner: NotionTransport, base = NOTION_API, o: PatientOptions = {}): NotionTransport {
  const sleep = o.sleep ?? pause;
  return {
    async send(method, url, headers, body, signal) {
      const isAPI = url.startsWith(base + "/");
      for (let attempt = 0; ; attempt++) {
        let answer: NotionResponse | undefined;
        let failure: unknown;
        try { answer = await inner.send(method, url, headers, body, signal); } catch (e) {
          if (signal?.aborted || e instanceof ReadOnlyViolation) throw e;
          failure = e;
        }
        if (answer && answer.status < 500 && (isAPI || answer.status !== 429)) return answer;
        const waits = !isAPI ? FILE_WAITS : answer ? API_BUSY_WAITS : API_WAITS;
        const wait = waits[attempt];
        if (wait === undefined) {
          if (!isAPI) return { status: 424, headers: {}, body: new Uint8Array(0) };
          if (answer) return answer;
          throw failure;
        }
        o.onWait?.(wait, answer ? `HTTP ${answer.status}` : "no connection");
        await sleep(wait * 1000, signal);
      }
    },
  };
}

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((done, fail) => {
  const stop = () => { clearTimeout(t); fail(new DOMException("aborted", "AbortError")); };
  const t = setTimeout(() => { signal?.removeEventListener("abort", stop); done(); }, ms);
  if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
});
