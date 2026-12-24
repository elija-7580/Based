// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { ChatEvent } from "../src/events.js";
import {
  ddgTarget, firstJSON, htmlToText, linkCitations, parseDuckDuckGoHTML, parseSearchJSON, queriesFrom, runResearch, sameSource, splitEvidence, webToolHost,
  type WebApi,
} from "../src/research/index.js";

const web = (pages: Record<string, string>, fail: string[] = []): WebApi & { searched: string[]; read: string[] } => {
  const searched: string[] = [], read: string[] = [];
  return {
    searched, read,
    async search(query) {
      searched.push(query);
      return Object.keys(pages).map((url) => ({ title: `Title ${url.slice(-1)}`, url, snippet: `snippet ${url}` }));
    },
    async fetch(url) {
      read.push(url);
      if (fail.includes(url)) throw new Error("HTTP 403");
      return { url, title: `Page ${url.slice(-1)}`, text: pages[url]! };
    },
  };
};

describe("Websuche: Antworten auslesen", () => {
  it("DuckDuckGo-HTML: Ziel aus uddg, Titel und Ausschnitt ohne Tags, Anzeigen weg", () => {
    const html = `<div class="result results_links"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa&amp;rut=x">Example <b>A</b></a>
      <a class="result__snippet" href="#">First &amp; best</a></div>
      <div class="result result--ad"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Ad</a></div>
      <div class="result"><a class="result__a" href="https://example.com/b">B</a><div class="result__snippet">Second</div></div>`;
    expect(parseDuckDuckGoHTML(html)).toEqual([
      { title: "Example A", url: "https://example.org/a", snippet: "First & best" },
      { title: "B", url: "https://example.com/b", snippet: "Second" },
    ]);
    expect(ddgTarget("javascript:alert(1)")).toBeUndefined();
  });

  it("SearXNG, Tavily und Brave", () => {
    expect(parseSearchJSON("searxng", { results: [{ title: "S", url: "https://s.org", content: "c" }, { title: "x", url: "ftp://no" }] })).toEqual([{ title: "S", url: "https://s.org", snippet: "c" }]);
    expect(parseSearchJSON("tavily", { results: [{ title: "T", url: "https://t.org", content: "tc" }] })[0]!.snippet).toBe("tc");
    expect(parseSearchJSON("brave", { web: { results: [{ title: "<b>B</b>", url: "https://b.org", description: "d" }] } })).toEqual([{ title: "B", url: "https://b.org", snippet: "d" }]);
  });

  it("HTML → Text: Titel, Überschriften, Listen; Skripte und Navigation fallen weg", () => {
    const { title, text } = htmlToText(`<html><head><title>Hi &amp; there</title><style>p{}</style></head><body><nav>Menu</nav>
      <h2>Heading</h2><p>One&nbsp;two</p><ul><li>a</li><li>b</li></ul><script>evil()</script><footer>foot</footer></body></html>`);
    expect(title).toBe("Hi & there");
    expect(text).toBe("## Heading\nOne two\n\n• a\n• b");
  });

  it("Werkzeuge lesen nur; Fehler kommen als Fehlerergebnis", async () => {
    const host = webToolHost(web({ "https://a.org/1": "x".repeat(25_000) }));
    expect(host.isWrite("web_search")).toBe(false);
    expect((await host.call("web_search", { query: "q" })).text).toContain("1. Title 1\n   https://a.org/1");
    const page = await host.call("web_fetch", { url: "https://a.org/1" });
    expect(page.text).toContain("Call web_fetch with offset 20000");
    expect((await host.call("web_fetch", { url: "file:///etc/passwd" })).isError).toBe(true);
  });
});

describe("Deep Research", () => {
  it("Hilfen: JSON finden, Anfragen, gleiche Quellen, Zitate verlinken", () => {
    expect(firstJSON("Sure:\n```json\n{\"a\":1}\n```")).toEqual({ a: 1 });
    expect(queriesFrom("1. first\n2. second\n- first", 3)).toEqual(["first", "second"]);
    expect(queriesFrom(`{"parts":["p"],"searches":["a"," a ","b"]}`, 3)).toEqual(["a", "b"]);
    expect(splitEvidence("Alpha [1]\n\nNEXT: done")).toEqual({ sheet: "Alpha [1]", done: true, gap: "done" });
    expect(splitEvidence("Alpha [1]\n**NEXT:** the price in 2026")).toEqual({ sheet: "Alpha [1]", done: false, gap: "the price in 2026" });
    expect(splitEvidence("Alpha [1]")).toEqual({ sheet: "Alpha [1]", done: false, gap: "" });
    expect(sameSource("https://www.x.org/a/?utm_source=t#top")).toBe(sameSource("https://x.org/a"));
    const linked = linkCitations("Fact [1]. Both [1, 2]. Unknown [9]. Link [x](y).", [{ n: 1, url: "https://a", title: "A" }, { n: 2, url: "https://b", title: "B [beta]" }]);
    expect(linked).toContain("Fact [[1]](https://a).");
    expect(linked).toContain("Both [[1]](https://a)[[2]](https://b).");
    expect(linked).toContain("Unknown [9].");
    expect(linked).toMatch(/## Sources\n\n1\. \[A\]\(https:\/\/a\)\n2\. \[B beta\]\(https:\/\/b\)$/);
  });

  it("Plan → Suchen → Lesen → Notizen → Bericht mit Quellen; Karten für jeden Schritt", async () => {
    const w = web({ "https://a.org/1": "Alpha is 42.", "https://b.org/2": "Beta is 7." }, ["https://b.org/2"]);
    const prompts: string[] = [];
    const write = async (_s: string, p: string) => {
      prompts.push(p);
      if (p.includes("Split this into the parts")) return `{"parts":["What is alpha?","What is beta?"],"searches":["alpha value","beta value"]}`;
      if (p.includes("evidence sheet up to date")) return "Alpha is 42 [1]. Beta is 7 [2].\n\nNEXT: done";
      return "Alpha is 42 [1] and beta 7 [2].\n\n## Conclusion\nDone.";
    };
    const events: ChatEvent[] = [];
    for await (const e of runResearch({ question: "Alpha and beta?", web: w, write, signal: new AbortController().signal, today: "2026-12-14" })) events.push(e);
    const names = events.filter((e) => e.type === "toolUse").map((e) => (e as Extract<ChatEvent, { type: "toolUse" }>).name);
    expect(names).toEqual(["research_plan", "web_search", "web_search", "web_fetch", "web_fetch", "research_notes"]);
    expect(w.read).toEqual(["https://a.org/1", "https://b.org/2"]); // gleiche Treffer der zweiten Suche nicht doppelt
    const failedRead = events.find((e) => e.type === "toolResult" && e.isError);
    expect(failedRead).toBeDefined();
    const plan = events.find((e) => e.type === "toolResult") as Extract<ChatEvent, { type: "toolResult" }>;
    expect(plan.output).toContain("- What is alpha?");
    const result = events.at(-1) as Extract<ChatEvent, { type: "result" }>;
    expect(result.type).toBe("result");
    expect(result.text).toContain("Alpha is 42 [[1]](https://a.org/1)");
    // Die nicht lesbare Seite zählt mit ihrem Ausschnitt als Quelle 2.
    expect(result.text).toContain("2. [Title 2](https://b.org/2)");
    expect(prompts.find((p) => p.includes("evidence sheet up to date"))).toContain("[2] Title 2");
    expect(prompts).toHaveLength(3); // Plan, Belegblatt, Bericht: nichts fehlte, also keine zweite Runde
  });

  it("Fehlt noch etwas, sucht die nächste Runde genau danach", async () => {
    const pages = [{ title: "One", url: "https://a.org/1", snippet: "" }, { title: "Two", url: "https://b.org/2", snippet: "" }];
    const searched: string[] = [], prompts: string[] = [];
    const w: WebApi = {
      search: async (q) => { searched.push(q); return [pages[searched.length - 1]!]; },
      fetch: async (url) => ({ url, title: url, text: `Text of ${url}` }),
    };
    const write = async (_s: string, p: string) => {
      prompts.push(p);
      if (p.includes("Split this into the parts")) return `{"parts":["Price"],"searches":["price"]}`;
      if (p.includes("new searches")) return `["price 2026","price"]`;
      if (p.includes("evidence sheet up to date")) return p.includes("[2]") ? "Old 5 [1]. New 6 [2].\nNEXT: done" : "Old 5 [1].\nNEXT: the price in 2026";
      return "It costs 6 [2].";
    };
    const out: ChatEvent[] = [];
    for await (const e of runResearch({ question: "Price?", web: w, write, signal: new AbortController().signal })) out.push(e);
    expect(searched).toEqual(["price", "price 2026"]);
    expect(prompts.find((p) => p.includes("new searches"))).toContain("the price in 2026");
    expect(out.some((e) => e.type === "toolResult" && e.output.includes("Still missing: the price in 2026"))).toBe(true);
    expect(out.at(-1)).toMatchObject({ type: "result", isError: false });
  });

  it("Ohne Quellen kein erfundener Bericht; Abbruch endet als gestoppt", async () => {
    const empty: WebApi = { search: async () => [], fetch: async () => { throw new Error("no"); } };
    const write = async (_s: string, p: string) => (p.includes("searches") ? `{"parts":["Q"],"searches":["q"]}` : "{}");
    const out: ChatEvent[] = [];
    for await (const e of runResearch({ question: "Q", web: empty, write, signal: new AbortController().signal, rounds: 1 })) out.push(e);
    expect(out.at(-1)).toMatchObject({ type: "result", isError: true });

    const abort = new AbortController();
    const stopped: ChatEvent[] = [];
    const slow = async () => { abort.abort(); return "{}"; };
    for await (const e of runResearch({ question: "Q", web: empty, write: slow, signal: abort.signal })) stopped.push(e);
    expect(stopped.at(-1)).toMatchObject({ type: "failed", stopped: true });
  });
});
