// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Prompt-Cache bei Anthropic: Marken am richtigen Platz, gleicher Anfang über Schritte und Nachrichten hinweg. Der
// Nachbau unten rechnet wie die API: abgelegt wird an jeder Marke, gelesen höchstens 20 Stellen vor einer Marke.
import type { JSONValue } from "@based/core";
import { describe, expect, it } from "vitest";
import { AnthropicProvider, estimateCost, historyFromEvents, ModelEngine, RedactingProvider, Redactor, runTurn, type ChatEvent, type ChatMessage, type ToolHost } from "../src/index.js";
import { bytes, collect, fakeFetch, instant } from "./helpers.js";

type Block = { type: string; cache_control?: unknown; [k: string]: unknown };
type Body = { system: string | Block[]; messages: { role: string; content: string | Block[] }[]; tools?: Block[] };

/** Die Anfrage als Folge von Blöcken in der Reihenfolge der API, ohne Marken; dazu die Stellen mit Marke. */
function render(body: Body) {
  const parts: string[] = [JSON.stringify(body.tools ?? [])];
  const marks: number[] = [];
  const add = (role: string, content: string | Block[]) => {
    for (const { cache_control, ...b } of typeof content === "string" ? [{ type: "text", text: content } as Block] : content) {
      parts.push(role + JSON.stringify(b));
      if (cache_control) marks.push(parts.length);
    }
  };
  // Aufeinanderfolgende Textblöcke im System-Prompt ergeben denselben Text wie einer: für den Vergleich reicht der Text.
  add("system", body.system);
  for (const m of body.messages) add(m.role, m.content);
  return { parts, marks };
}

function fakeCache() {
  const stored = new Set<string>();
  return (body: Body) => {
    const { parts, marks } = render(body);
    const size = (n: number) => parts.slice(0, n).join("").length;
    let read = 0;
    for (const m of marks) for (let n = m; n > 0 && n > m - 20; n--) if (stored.has(parts.slice(0, n).join("\n"))) { read = Math.max(read, size(n)); break; }
    for (const m of marks) stored.add(parts.slice(0, m).join("\n"));
    return { read, total: size(parts.length), marks: marks.length };
  };
}

const reply = (blocks: ({ text: string } | { tool: string; input: JSONValue })[], n: number) => {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  // Gedacht wird in jedem Schritt; im wieder aufgebauten Verlauf fehlt es (historyFromEvents).
  const thought = ev("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "" } }) + ev("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: `s${n}` } });
  const body = thought + blocks.map((b, i) => "text" in b
    ? ev("content_block_start", { index: i + 1, content_block: { type: "text", text: "" } }) + ev("content_block_delta", { index: i + 1, delta: { type: "text_delta", text: b.text } })
    : ev("content_block_start", { index: i + 1, content_block: { type: "tool_use", id: `t${n}_${i}`, name: b.tool, input: {} } }) + ev("content_block_delta", { index: i + 1, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } })).join("");
  return { status: 200, parts: [bytes(ev("message_start", { message: { usage: { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 90 } } }) + body + ev("message_delta", { delta: { stop_reason: blocks.some((b) => "tool" in b) ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }))] };
};

const host: ToolHost = {
  specs: ["read_page", "search"].map((name) => ({ name, description: `${name} `.repeat(200), inputSchema: { type: "object" } })),
  isWrite: () => false,
  call: async (name) => ({ text: `${name} result `.repeat(100), isError: false }),
};

/** Zwei Nachrichten im selben Chat, je zwei Werkzeugschritte und eine Antwort; die Hinweise im System-Prompt wechseln. */
async function chat(wrap: (p: AnthropicProvider) => AnthropicProvider | RedactingProvider, hints: [string, string]) {
  const f = fakeFetch([0, 1].flatMap((t) => [
    reply([{ text: "Looking." }, { tool: "search", input: { query: "anna@example.org" } }], t * 3), reply([{ tool: "read_page", input: { id: "p" } }, { tool: "search", input: {} }], t * 3 + 1), reply([{ text: `Answer ${t}` }], t * 3 + 2),
  ]));
  const provider = wrap(new AnthropicProvider({ apiKey: "k", fetch: f.fetch, retry: instant() }));
  const engine = new ModelEngine({ provider, model: "claude-opus-5-6", tools: host, policy: { mode: "free" }, today: () => "2026-12-25" });
  let events: ChatEvent[] = [];
  const usage: ChatEvent[] = [];
  let history: ChatMessage[] = [];
  for (const [t, system] of hints.entries()) {
    const prompt = `Question ${t} for anna@example.org`;
    const turn = await collect(runTurn(engine, { prompt, history, system }, new AbortController().signal));
    usage.push(...turn.filter((e) => e.type === "usage"));
    events = [...events, { type: "userMessage", id: `u${t}`, text: prompt } as ChatEvent, ...turn];
    history = historyFromEvents(events as Parameters<typeof historyFromEvents>[0]);
  }
  return { bodies: f.requests.map((r) => r.body as unknown as Body), usage };
}

describe("Anthropic prompt cache", () => {
  for (const [name, wrap] of [["plain", (p: AnthropicProvider) => p], ["redacted", (p: AnthropicProvider) => new RedactingProvider(p, new Redactor())]] as const) {
    it(`each step reads the step before, the next message at least tools and the fixed prompt (${name})`, async () => {
      const changing = await chat(wrap, ["Skill A", "Skill B"]);
      const cache = fakeCache();
      const seen = changing.bodies.map((b) => cache(b));
      expect(seen).toHaveLength(6);
      for (const s of seen) expect(s.marks).toBeLessThanOrEqual(4);
      const sizes = changing.bodies.map((b) => { const { parts } = render(b); return parts.slice(0, 2).join("").length; });
      expect(seen[0]!.read).toBe(0);
      expect(seen[1]!.read).toBe(seen[0]!.total);
      expect(seen[2]!.read).toBe(seen[1]!.total);
      expect(seen[3]!.read, "neue Nachricht mit anderem Skill").toBe(sizes[3]);
      expect(seen[4]!.read).toBe(seen[3]!.total);

      // Bleibt der System-Prompt gleich, zählt auch der Verlauf bis zur vorigen Frage.
      const same = await chat(wrap, ["Skill A", "Skill A"]);
      const again = fakeCache();
      const kept = same.bodies.map((b) => again(b));
      expect(kept[3]!.read).toBe(kept[0]!.total);
    });
  }

  it("the text the model reads stays the same; without tools nothing is marked", () => {
    const p = new AnthropicProvider({ apiKey: "k" });
    const messages: ChatMessage[] = [
      { role: "system", content: "Base.\n\n# Agent instructions\nBe kind." }, { role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" },
    ];
    const opts = { model: "claude-opus-5-6", tools: [], maxTokens: 10 };
    const strip = (v: unknown): string => {
      const { parts } = render(v as Body);
      return parts.slice(1).join("|");
    };
    const plain = p.request(messages, opts).body, marked = p.request(messages, { ...opts, cache: { prefix: "Base." } }).body;
    expect(JSON.stringify(plain)).not.toContain("cache_control");
    expect((marked.system as unknown as Block[]).map((b) => b.text).join("")).toBe(plain.system);
    expect(strip({ ...marked, system: "" })).toBe(strip({ ...plain, system: "" }));
    // Passt der Anfang nicht (anderer Prompt), bleibt es bei einem Block; leerer Text nimmt keine Marke an.
    expect(p.request(messages, { ...opts, cache: { prefix: "Other" } }).body.system).toHaveLength(1);
    expect(p.request([{ role: "user", content: "" }], { ...opts, cache: { prefix: "" } }).body.messages).toEqual([{ role: "user", content: "" }]);
  });

  it("usage counts cached input in full, the price does not", async () => {
    const { usage } = await chat((p) => p, ["", ""]);
    expect(usage[0]).toMatchObject({ inputTokens: 1000, outputTokens: 5, cacheReadTokens: 900, cacheWriteTokens: 90 });
    expect(usage[0]).not.toHaveProperty("priceUnknown");
    const u = { inputTokens: 1000, outputTokens: 5, cacheReadTokens: 900, cacheWriteTokens: 90 };
    expect((usage[0] as { costUSD: number }).costUSD).toBeCloseTo(estimateCost("anthropic/claude-opus-5-6", u), 12);
    // Katalog: 4 USD Eingabe, 0,20 USD Cache-Lesen, 20 USD Ausgabe; Ablegen kostet das 1,25-Fache der Eingabe.
    expect(estimateCost("anthropic/claude-opus-5-6", u)).toBeCloseTo((10 * 4 + 90 * 1.25 * 4 + 900 * 0.2 + 5 * 20) / 1e6, 12);
    // Ohne Katalogeintrag bleibt es bei der Preisklasse aus dem Namen und dem allgemeinen Cache-Faktor.
    expect(estimateCost("anthropic/claude-opus-x", u)).toBeCloseTo((212.5 * 5 + 5 * 25) / 1e6, 12);
  });
});
