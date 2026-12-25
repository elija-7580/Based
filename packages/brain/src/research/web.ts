// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Websuche und Seiten lesen für den Chat (14. 12. 2026, nach Odysseus: services/search/providers.py und content.py,
// github.com/odysseus-dev/odysseus, AGPL-3.0-or-later – nachgebaut, nicht kopiert). Das Netz erreicht nur der
// Based-Server (Browser dürfen fremde Seiten nicht lesen, CORS); hier stehen Form der Werkzeuge, das Auslesen der
// Antworten der Suchanbieter und HTML → Text. Beide Werkzeuge lesen nur.
import type { JSONValue } from "@based/core";
import type { ToolHost, ToolResult } from "../engine.js";
import type { ToolSpec } from "../messages.js";

export const WEB_SEARCH_TOOL = "web_search";
export const WEB_FETCH_TOOL = "web_fetch";
/** So viele Zeichen Seitentext gibt `web_fetch` höchstens auf einmal zurück. */
export const WEB_FETCH_MAX_CHARS = 20_000;
export const WEB_SEARCH_MAX = 10;

export interface WebHit { title: string; url: string; snippet: string }
export interface WebPage { url: string; title: string; text: string; /** Text wurde gekürzt (mehr mit `offset`). */ truncated?: boolean; contentType?: string }

/** Was die Werkzeuge vom Host brauchen (Server direkt, App über HTTP). */
export interface WebApi {
  search(query: string, limit: number, signal?: AbortSignal): Promise<WebHit[]>;
  fetch(url: string, signal?: AbortSignal): Promise<WebPage>;
}

export const WEB_TOOL_SPECS: ToolSpec[] = [
  {
    name: WEB_SEARCH_TOOL,
    description: "Search the public web (read-only). Returns titles, URLs and short snippets. Use for current facts, prices, news, documentation and anything outside the user's workspace; then read the best results with web_fetch and cite their URLs.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query, a few precise words" },
        limit: { type: "integer", minimum: 1, maximum: WEB_SEARCH_MAX, description: "Number of results (default 6)" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: WEB_FETCH_TOOL,
    description: `Read one public web page or PDF as plain text (read-only). Long pages come in parts of ${WEB_FETCH_MAX_CHARS} characters: pass offset to continue. Cite the URL when you use what it says.`,
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "http(s) URL" },
        offset: { type: "integer", minimum: 0, description: "Skip this many characters of the page text" },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
];

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Treffer als Text fürs Modell: nummeriert, mit Adresse. */
export function formatHits(query: string, hits: readonly WebHit[]): string {
  if (!hits.length) return `No web results for “${query}”.`;
  return [`Web results for “${query}”:`, ...hits.map((h, i) => `${i + 1}. ${h.title || h.url}\n   ${h.url}${h.snippet ? `\n   ${h.snippet}` : ""}`)].join("\n");
}

/** Seite als Text fürs Modell; `offset` blättert weiter. */
export function formatPage(page: WebPage, offset = 0): string {
  const part = page.text.slice(offset, offset + WEB_FETCH_MAX_CHARS);
  const more = offset + WEB_FETCH_MAX_CHARS < page.text.length;
  const head = `${page.title || page.url}\n${page.url}\n`;
  const tail = more ? `\n\n[Page continues: ${page.text.length - offset - WEB_FETCH_MAX_CHARS} more characters. Call web_fetch with offset ${offset + WEB_FETCH_MAX_CHARS}.]` : "";
  return head + "\n" + (part || "(no readable text)") + tail;
}

export function webToolHost(api: WebApi): ToolHost {
  return {
    specs: WEB_TOOL_SPECS,
    isWrite: () => false,
    parallel: () => true,
    async call(name: string, input: JSONValue, signal?: AbortSignal): Promise<ToolResult> {
      const o = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, JSONValue>;
      try {
        if (name === WEB_SEARCH_TOOL) {
          const query = str(o.query).trim();
          if (!query) return { text: "query is required", isError: true };
          const limit = Math.max(1, Math.min(WEB_SEARCH_MAX, typeof o.limit === "number" ? Math.floor(o.limit) : 6));
          return { text: formatHits(query, await api.search(query, limit, signal)), isError: false };
        }
        if (name === WEB_FETCH_TOOL) {
          const url = str(o.url).trim();
          if (!/^https?:\/\//i.test(url)) return { text: "url must start with http:// or https://", isError: true };
          const offset = typeof o.offset === "number" && o.offset > 0 ? Math.floor(o.offset) : 0;
          return { text: formatPage(await api.fetch(url, signal), offset), isError: false };
        }
        return { text: `Unknown tool ${name}`, isError: true };
      } catch (e) {
        return { text: `Web ${name === WEB_SEARCH_TOOL ? "search" : "fetch"} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
      }
    },
  };
}

/** Die App spricht den Based-Server an (`/web/v1/search`, `/web/v1/fetch`). */
export function httpWebApi(server: { url: string; token: string }, opts: { fetch?: typeof fetch } = {}): WebApi {
  const base = server.url.replace(/\/+$/, "");
  const post = async <T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> => {
    const res = await (opts.fetch ?? fetch)(base + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (!res.ok) throw new Error(res.status === 404 && !data.error ? "Your Based server is too old for web search. Update it and try again." : (data.error ?? `HTTP ${res.status}`));
    return data;
  };
  return {
    search: async (query, limit, signal) => (await post<{ results: WebHit[] }>("/web/v1/search", { query, limit }, signal)).results ?? [],
    fetch: async (url, signal) => post<WebPage>("/web/v1/fetch", { url }, signal),
  };
}

// MARK: Antworten der Suchanbieter auslesen

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é", copy: "©", reg: "®", euro: "€", middot: "·", bull: "•" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

const plain = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** DuckDuckGo-HTML (html.duckduckgo.com/html/, ohne Schlüssel): Treffer aus `.result__a` und `.result__snippet`. */
export function parseDuckDuckGoHTML(html: string, limit = WEB_SEARCH_MAX): WebHit[] {
  const out: WebHit[] = [];
  const blocks = html.split(/<div[^>]+class="[^"]*\bresult\b[^"]*"/i).slice(1);
  for (const b of blocks) {
    const a = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(b) ?? /<a[^>]+href="([^"]+)"[^>]*class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(b);
    if (!a) continue;
    const url = ddgTarget(decodeEntities(a[1]!));
    if (!url || /duckduckgo\.com\/y\.js/.test(url)) continue; // Anzeigen
    const snip = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/i.exec(b);
    if (out.some((h) => h.url === url)) continue;
    out.push({ title: plain(a[2]!), url, snippet: snip ? plain(snip[1]!) : "" });
    if (out.length >= limit) break;
  }
  return out;
}

/** `//duckduckgo.com/l/?uddg=<ziel>` → Ziel; direkte Adressen bleiben. */
export function ddgTarget(href: string): string | undefined {
  try {
    const u = new URL(href, "https://duckduckgo.com/");
    if (/(^|\.)duckduckgo\.com$/.test(u.hostname)) {
      const t = u.searchParams.get("uddg");
      return t && /^https?:\/\//i.test(t) ? t : undefined;
    }
    return /^https?:$/.test(u.protocol) ? u.href : undefined;
  } catch {
    return undefined;
  }
}

type Obj = Record<string, unknown>;
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => !!x && typeof x === "object") : []);
const hit = (title: unknown, url: unknown, snippet: unknown): WebHit | undefined => (/^https?:\/\//i.test(str(url)) ? { title: plain(str(title)), url: str(url), snippet: plain(str(snippet)) } : undefined);

/** SearXNG `/search?format=json`, Tavily `/search`, Brave `/res/v1/web/search`. */
export function parseSearchJSON(provider: "searxng" | "tavily" | "brave", data: unknown, limit = WEB_SEARCH_MAX): WebHit[] {
  const d = (data && typeof data === "object" ? data : {}) as Obj;
  const rows = provider === "brave" ? arr((d.web as Obj | undefined)?.results) : arr(d.results);
  return rows
    .map((r) => (provider === "brave" ? hit(r.title, r.url, r.description) : hit(r.title, r.url, r.content)))
    .filter((h): h is WebHit => !!h)
    .slice(0, limit);
}

// MARK: HTML → Text

/** Lesbarer Text einer Seite: Titel, Absätze als Zeilen, ohne Skripte, Navigation und Fußzeilen. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  let body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  // Hauptinhalt bevorzugen, wenn die Seite ihn auszeichnet.
  const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(body);
  if (main && plain(main[2]!).length > 400) body = main[2]!;
  body = body
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|header|form|aside)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<h([1-6])\b[^>]*>/gi, (_m, n: string) => "\n\n" + "#".repeat(Number(n)) + " ")
    .replace(/<\/(p|div|section|article|h[1-6]|ul|ol|tr|table|blockquote|pre|dd|dt)>/gi, "\n")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}
