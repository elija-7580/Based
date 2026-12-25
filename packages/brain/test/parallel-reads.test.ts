// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Lesende Aufrufe einer Antwort laufen zusammen; alles andere bleibt nacheinander, in der Reihenfolge der Aufrufe.
import { describe, expect, it } from "vitest";
import { attributeMemories, combineToolHosts, ModelEngine, PARALLEL_READS, RedactingProvider, Redactor, runTurn, type ChatEvent, type ToolHost, type ToolPolicy } from "../src/index.js";
import { AgentReplays } from "../src/agents/replay.js";
import { webToolHost } from "../src/research/web.js";
import { collect, ScriptedProvider } from "./helpers.js";

const call = (id: string, name: string, args: Record<string, unknown> = {}) => ({ id, name, arguments: args });
const script = (calls: ReturnType<typeof call>[]) => [{ text: "", calls }, { text: "Done." }];

/** Jeder Aufruf endet erst, wenn der Test ihn freigibt oder nichts Neues mehr startet; spätere enden zuerst. */
function probe(parallel: readonly string[] | undefined) {
  const log: string[] = [];
  let running = 0, most = 0;
  const waiting: (() => void)[] = [];
  const host: ToolHost = {
    specs: ["fetch", "note", "create_page"].map((name) => ({ name, description: name, inputSchema: {} })),
    isWrite: (n) => n === "create_page",
    ...(parallel ? { parallel: (n: string) => parallel.includes(n) } : {}),
    call: async (name, input) => {
      const id = `${name}:${(input as { n: number }).n}`;
      log.push(`start ${id}`);
      most = Math.max(most, ++running);
      await new Promise<void>((resolve) => { waiting.push(resolve); setTimeout(() => { waiting.pop()?.(); }, 5); });
      running--;
      log.push(`end ${id}`);
      return { text: `result ${id}`, isError: false };
    },
  };
  return { host, log, most: () => most };
}

async function run(host: ToolHost, calls: ReturnType<typeof call>[], policy: ToolPolicy = { mode: "free" }, id?: string) {
  const provider = new ScriptedProvider(script(calls));
  if (id) Object.assign(provider, { id });
  const events = await collect(runTurn(new ModelEngine({ provider, model: "m", tools: host, policy, today: () => "2026-12-25" }), { prompt: "go" }, new AbortController().signal));
  return { events, results: provider.seen[1]!.filter((m) => m.role === "tool").map((m) => [m.toolCallID, m.content]) };
}

const fetches = (n: number) => Array.from({ length: n }, (_, i) => call(`c${i}`, "fetch", { n: i }));

describe("parallel reads", () => {
  it("run together, at most four at a time; events and results are the same as one after another", async () => {
    const together = probe(["fetch"]), apart = probe(undefined);
    const a = await run(together.host, fetches(6)), b = await run(apart.host, fetches(6));
    expect(together.most()).toBe(PARALLEL_READS);
    expect(apart.most()).toBe(1);
    expect(a.events).toEqual(b.events);
    expect(a.results).toEqual(b.results);
    expect(a.results.map(([id]) => id)).toEqual(["c0", "c1", "c2", "c3", "c4", "c5"]);
  });

  it("a write waits for every read before it and holds back every read after it", async () => {
    const p = probe(["fetch", "create_page"]); // auch eine falsche Zusage macht eine Änderung nicht gleichzeitig
    await run(p.host, [call("a", "fetch", { n: 0 }), call("b", "fetch", { n: 1 }), call("c", "create_page", { n: 2 }), call("d", "fetch", { n: 3 }), call("e", "fetch", { n: 4 })]);
    const at = (s: string) => p.log.indexOf(s);
    expect(at("start create_page:2")).toBeGreaterThan(Math.max(at("end fetch:0"), at("end fetch:1")));
    expect(Math.min(at("start fetch:3"), at("start fetch:4"))).toBeGreaterThan(at("end create_page:2"));
    expect(p.most()).toBe(2);
  });

  it("stays one after another without the promise of the host, when someone is asked, and for local models", async () => {
    const calls = fetches(3);
    const other = probe(["note"]);
    await run(other.host, calls);
    expect(other.most()).toBe(1);
    const asked: string[] = [];
    const approve = async (c: { id: string }) => { asked.push(c.id); return true; };
    for (const policy of [{ mode: "ask", approve }, { mode: "free", rules: () => "ask", approve }, { mode: "free", rules: async () => "deny" as const }] satisfies ToolPolicy[]) {
      const p = probe(["fetch"]);
      const { events } = await run(p.host, calls, policy);
      expect(p.most()).toBeLessThanOrEqual(1);
      const order = events.filter((e) => e.type === "toolUse" || e.type === "toolResult").map((e) => (e as { id: string }).id);
      expect(order).toEqual(["c0", "c0", "c1", "c1", "c2", "c2"]);
    }
    expect(asked).toEqual(["c0", "c1", "c2", "c0", "c1", "c2"]);
    const ollama = probe(["fetch"]);
    await run(ollama.host, calls, { mode: "free" }, "ollama");
    expect(ollama.most()).toBe(1);
  });

  it("a rule set while reads run still stops the call it is about", async () => {
    let blocked = false;
    const p = probe(["fetch"]);
    const rules: ToolPolicy["rules"] = (c) => {
      const verdict = blocked && c.id === "c1" ? "deny" as const : undefined;
      if (c.id === "c1") blocked = true; // gesperrt nach der Vorauswahl, vor der Ausführung
      return verdict;
    };
    const { results } = await run(p.host, fetches(3), { mode: "free", rules });
    expect(results[1]).toEqual(["c1", "A permission rule blocks this action."]);
    expect(p.log).not.toContain("start fetch:1");
  });

  it("stop ends the turn while reads are running", async () => {
    const stop = new AbortController();
    const host: ToolHost = { ...probe(["fetch"]).host, call: () => new Promise(() => undefined) };
    const events: ChatEvent[] = [];
    for await (const e of runTurn(new ModelEngine({ provider: new ScriptedProvider(script(fetches(3))), model: "m", tools: host, policy: { mode: "free" } }), { prompt: "go" }, stop.signal)) {
      events.push(e);
      if (e.type === "toolUse") setTimeout(() => stop.abort(), 5);
    }
    expect(events.at(-1)).toEqual({ type: "failed", message: "Stopped.", stopped: true });
    expect(events.filter((e) => e.type === "toolUse")).toHaveLength(1);
  });

  it("a recorded run with reads that end out of order replays", async () => {
    const replays = new AgentReplays();
    replays.setEnabled(true);
    const p = probe(["fetch"]);
    const engine = new ModelEngine({ provider: new ScriptedProvider(script(fetches(4))), model: "m", tools: p.host, policy: { mode: "free" } });
    const request = { prompt: "go" };
    const session = replays.capture("run", engine, request)!;
    const events: ChatEvent[] = [];
    for await (const e of runTurn(session.engine, request, new AbortController().signal)) { events.push(e); session.push(e); }
    session.finish();
    expect(p.most()).toBe(4);
    expect(p.log.filter((l) => l.startsWith("end"))).not.toEqual(["end fetch:0", "end fetch:1", "end fetch:2", "end fetch:3"]);
    expect((await replays.replay(replays.list()[0]!.id, request)).events).toEqual(events);
  });

  it("web search and page reading take part, through every wrapper; workspace tools do not", () => {
    const web = webToolHost({ search: async () => [], fetch: async (url) => ({ url, title: "", text: "" }) });
    const host = attributeMemories(new RedactingProvider(new ScriptedProvider([]), new Redactor()).guard(combineToolHosts(probe(undefined).host, web)), { id: "a", name: "A" });
    expect(["web_search", "web_fetch", "note", "create_page", "unknown"].map((n) => host.parallel!(n))).toEqual([true, true, false, false, false]);
  });
});
