// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gesprächsführung nach Odysseus: Bearbeiten, Neu schreiben (mit Fassungen), Kürzer, Abzweigen, Anheften, /compact,
// Slash-Befehle und Export – Controller gegen den echten ChatHost auf einem In-Memory-Store.
import { MemoryPersistence, WorkspaceStore, attachSearchIndex, type JSONValue } from "@based/core";
import { foldTranscript, historyFromEvents, type ChatEngine, type ChatEvent, type ChatMeta, type ChatRequest, type StoredChatEvent } from "@based/brain";
import { describe, expect, it } from "vitest";
import { ChatHost, type ChatLoaded, type ToolCatalog } from "../worker/chat.js";
import { ChatController, researchQuestion, type ChatBackend } from "./controller.js";
import { chatToMarkdown, exportFileName, filterChatCommands, memoryTitle, parseChatCommand, parseSkillDraft, skillCommands, slashQuery, speakableText } from "./commands.js";
import type { WebApi } from "@based/brain/research";
import { matchChats } from "./ChatView.js";

/** Antwortet mit „A<n>: <prompt>“ und merkt sich jede Anfrage. */
class EchoEngine implements ChatEngine {
  readonly label = "echo";
  constructor(private readonly log: ChatRequest[]) {}
  async *run(request: ChatRequest): AsyncIterable<ChatEvent> {
    this.log.push(request);
    const text = request.system?.includes("the handover you write now") ? "SUMMARY" : `A${this.log.length}: ${request.prompt}`;
    yield { type: "started", model: "echo" };
    yield { type: "text", text };
    yield { type: "result", text, isError: false };
  }
}

/** Antwortet wie ein Modell in einer Recherche (Plan, Belegblatt, Bericht) und merkt sich die Prompts. */
class ResearchEngine implements ChatEngine {
  readonly label = "research";
  constructor(private readonly log: ChatRequest[]) {}
  async *run(request: ChatRequest): AsyncIterable<ChatEvent> {
    this.log.push(request);
    const p = request.prompt;
    const text = p.includes("Split this into the parts") ? `{"parts":["Who makes it?"],"searches":["based notes app"]}`
      : p.includes("evidence sheet up to date") ? "Based is made by Elija [1].\nNEXT: done"
      : p.includes("the page the person keeps") ? "Based is a notes app [1].\n\n## Conclusion\nYes."
      : `A: ${p}`;
    yield { type: "started", model: "echo" };
    yield { type: "text", text };
    yield { type: "result", text, isError: false };
  }
}

function setup(o: { web?: () => Promise<WebApi | string>; research?: boolean } = {}) {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const search = attachSearchIndex(store);
  const host = new ChatHost(store, () => search.index);
  const call = <T>(a: Parameters<ChatHost["handle"]>[0]) => Promise.resolve(host.handle(a)).then((r) => structuredClone(r) as T);
  const backend: ChatBackend = {
    chatList: () => call({ op: "list" }),
    chatCreate: (title) => call(title ? { op: "create", title } : { op: "create" }),
    chatLoad: (id) => call<ChatLoaded>({ op: "load", id }),
    chatSave: (id, base, events: StoredChatEvent[], meta?: ChatMeta, expectedEvents?: number, revision?: string) => call({ op: "save", id, base, events, ...(meta ? { meta } : {}), ...(expectedEvents !== undefined ? { expectedEvents } : {}), ...(revision ? { revision } : {}) }),
    chatDelete: (id) => call({ op: "delete", id }),
    chatToolSpecs: () => call<ToolCatalog>({ op: "toolSpecs" }),
    chatTool: (name, input: JSONValue) => call({ op: "tool", name, input }),
    chatRename: (id, title) => call({ op: "rename", id, title }),
    chatPin: (id, pinned) => call({ op: "pin", id, pinned }),
    chatFork: (id, upTo, title) => call(title ? { op: "fork", id, upTo, title } : { op: "fork", id, upTo }),
  };
  const log: ChatRequest[] = [];
  const c = new ChatController({ backend, saveEveryMs: 1, ...(o.web ? { web: o.web } : {}) });
  c.setEngineFactory(() => (o.research ? new ResearchEngine(log) : new EchoEngine(log)));
  const idle = async () => {
    for (let i = 0; i < 300 && (c.getState().running || c.getState().waiting.length > 0); i++) await new Promise((r) => setTimeout(r, 2));
    await new Promise((r) => setTimeout(r, 5));
  };
  const users = () => foldTranscript(c.getState().events).items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);
  return { host, c, idle, log, users };
}

describe("Gesprächsführung (Odysseus)", () => {
  it("/artifact keeps the request in history, including on regenerate, and keeps preparation hooks", async () => {
    const { c, idle, log, users } = setup();
    const original = "/artifact Make a slider";
    const prepared: string[] = [];
    c.hooks.prepare = async text => {
      prepared.push(text);
      return { system: "Use current context" };
    };
    c.send(original);
    await idle();
    await c.rewrite(1, "again");
    await idle();
    expect(users()).toEqual([original]);
    expect(prepared).toEqual([original, original]);
    expect(log).toHaveLength(2);
    for (const request of log) {
      expect(request.prompt).toContain("fenced html");
      expect(request.prompt).toMatch(/Make a slider$/);
      expect(request.system).toBe("Use current context");
    }
  });

  it("Edit ersetzt die Nachricht und alles danach – gespeichert, nicht nur angezeigt", async () => {
    const { host, c, idle, users } = setup();
    c.send("one");
    await idle();
    c.send("two");
    await idle();
    expect(c.edit(1)).toBe("one");
    expect(c.getState().editing).toBe(1);
    c.send("one, better");
    await idle();
    expect(users()).toEqual(["one, better"]);
    expect(c.getState().editing).toBeUndefined();
    const saved = host.chats.load(c.getState().chatID!);
    expect(saved.filter((e) => e.type === "userMessage").map((e) => (e as { text: string }).text)).toEqual(["one, better"]);
  });

  it("Regenerate behält die alte Fassung als Variante; Shorter bekommt die alte Antwort und die Anweisung", async () => {
    const { c, idle, log, users } = setup();
    c.send("explain sync");
    await idle();
    c.send("and now?");
    await idle();
    await c.rewrite(1, "again");
    await idle();
    expect(users(), "alles nach dem Turn weicht").toEqual(["explain sync"]);
    let turn = foldTranscript(c.getState().events).items.find((i) => i.kind === "assistant");
    expect(turn?.kind === "assistant" && turn.turn.variants.map((v) => v.text)).toEqual(["A1: explain sync"]);
    expect(turn?.kind === "assistant" && turn.turn.variantLabel).toBe("again");

    await c.rewrite(1, "shorter");
    await idle();
    const req = log.at(-1)!;
    expect(req.prompt).toMatch(/too long for me/);
    expect(req.history?.slice(-2)).toEqual([{ role: "user", content: "explain sync" }, { role: "assistant", content: "A3: explain sync" }]);
    turn = foldTranscript(c.getState().events).items.find((i) => i.kind === "assistant");
    expect(turn?.kind === "assistant" && turn.turn.variants.map((v) => v.label ?? "first")).toEqual(["first", "again"]);
    expect(turn?.kind === "assistant" && turn.turn.variantLabel).toBe("shorter");
    // Ist eine frühere Fassung zu sehen, wird die gekürzt, nicht die neueste.
    await c.rewrite(1, "simpler", "A1: explain sync");
    await idle();
    expect(log.at(-1)!.history?.at(-1)).toEqual({ role: "assistant", content: "A1: explain sync" });
    // Die Nutzer-Nachricht im Verlauf bleibt die echte Frage, nicht die Anweisung.
    expect(historyFromEvents(c.getState().events)[0]).toEqual({ role: "user", content: "explain sync" });
  });

  it("Fork legt einen neuen Chat bis zur gewählten Antwort an; der alte bleibt", async () => {
    const { host, c, idle, users } = setup();
    c.send("a");
    await idle();
    c.send("b");
    await idle();
    const old = c.getState().chatID!;
    await c.fork(1);
    expect(c.getState().chatID).not.toBe(old);
    expect(users()).toEqual(["a"]);
    expect(host.chats.get(c.getState().chatID!)?.forkedFrom).toBe(old);
    expect(host.chats.load(old).filter((e) => e.type === "userMessage")).toHaveLength(2);
  });

  it("Anheften und Umbenennen schreiben nur ihr Feld", async () => {
    const { host, c, idle } = setup();
    c.send("hello");
    await idle();
    const id = c.getState().chatID!;
    await c.setPinned(true);
    expect(host.chats.get(id)?.pinned).toBe(true);
    await c.rename("Greeting");
    expect(host.chats.get(id)?.title).toBe("Greeting");
    await c.setPinned(false);
    expect(host.chats.get(id)?.pinned).toBeUndefined();
  });

  it("/compact: das Modell bekommt danach nur die Zusammenfassung, die Anzeige behält alles", async () => {
    const { c, idle, log, users } = setup();
    c.send("first");
    await idle();
    c.send("second");
    await idle();
    expect(await c.compact()).toBe(2);
    c.send("third");
    await idle();
    expect(users()).toEqual(["first", "second", "third"]);
    const req = log.at(-1)!;
    expect(req.prompt).toBe("third");
    expect(req.history).toHaveLength(2);
    expect(req.history?.[0]?.content).toMatch(/SUMMARY/);
    expect(await c.compact(), "zweites /compact fasst nur Neues zusammen und zählt weiter").toBe(3);
  });
});

describe("Slash-Befehle und Export", () => {
  it("Menü filtert, Parser kennt nur echte Befehle", () => {
    expect(slashQuery("/re")).toBe("re");
    expect(slashQuery("/rename x")).toBeUndefined();
    expect(filterChatCommands("re").map((c) => c.name).slice(0, 4)).toEqual(["research", "remember", "retry", "rename"]);
    expect(parseChatCommand("/rename  Trip plan ")).toEqual({ name: "rename", arg: "Trip plan" });
    expect(parseChatCommand("/etc/hosts is broken")).toBeUndefined();
    expect(parseChatCommand("/unknown")).toBeUndefined();
  });

  it("Export als Markdown, Dateiname ohne störende Zeichen, Vorlesetext ohne Markdown", () => {
    const events: StoredChatEvent[] = [
      { type: "userMessage", text: "Plan the trip" },
      { type: "started", model: "m1" },
      { type: "toolUse", id: "t1", name: "create_page", input: { title: "Trip" } },
      { type: "toolResult", id: "t1", output: "ok", isError: false },
      { type: "text", text: "Done: **Trip**." },
      { type: "result", text: "Done: **Trip**.", isError: false },
      { type: "compacted", summary: "S", turns: 1 },
    ];
    expect(chatToMarkdown("Trip", events)).toBe("# Trip\n\n## You\n\nPlan the trip\n\n## Based (m1)\n\n- create_page: Trip\n\nDone: **Trip**.\n\n> Earlier messages summarized (1).\n");
    expect(exportFileName("a/b: c?")).toBe("a b c.md");
    expect(speakableText("## Hi\n- **bold** [link](http://x)\n```js\nx\n```")).toBe("Hi bold link (code)");
  });

  it("Chat-Suche über Titel und Kurzfassung", () => {
    const base = { createdAt: 0, updatedAt: 0, usage: { inputTokens: 0, outputTokens: 0, costUSD: 0, estimated: false }, events: 0 };
    const chats = [{ ...base, id: "1", title: "Trip", summary: "Lisbon" }, { ...base, id: "2", title: "Taxes" }];
    expect(matchChats(chats, "lis").map((c) => c.id)).toEqual(["1"]);
    expect(matchChats(chats, "").map((c) => c.id)).toEqual(["1", "2"]);
  });
});

describe("Deep Research, Vorlagen, Memory (Odysseus, Etappe 2)", () => {
  const web: WebApi = {
    search: async () => [{ title: "Based", url: "https://basednotes.app/", snippet: "notes" }],
    fetch: async (url) => ({ url, title: "Based – notes", text: "Based is a notes app by Elija." }),
  };

  it("/research: Plan, Suche, Quelle, Bericht mit Quelle; steht als /research im Verlauf", async () => {
    const { c, idle, log } = setup({ web: async () => web, research: true });
    c.research("Who makes Based?");
    await idle();
    const events = c.getState().events;
    expect((events[0] as { text: string }).text).toBe("/research Who makes Based?");
    expect(researchQuestion("/research Who makes Based?")).toBe("Who makes Based?");
    expect(events.filter((e) => e.type === "toolUse").map((e) => (e as { name: string }).name)).toEqual(["research_plan", "web_search", "web_fetch", "research_notes"]);
    const t = foldTranscript(events).items.find((i) => i.kind === "assistant");
    expect(t?.kind === "assistant" && t.turn.text).toContain("Based is a notes app [[1]](https://basednotes.app/)");
    expect(t?.kind === "assistant" && t.turn.text).toContain("## Sources\n\n1. [Based – notes](https://basednotes.app/)");
    expect(log.length).toBe(3); // Plan mit Suchen, Belegblatt (nichts fehlt: keine zweite Runde), Bericht
  });

  it("/research ohne Server sagt, warum; Antwort als Seite speichern legt eine Seite an", async () => {
    const off = setup({ web: async () => "Web search needs a Based server." });
    off.c.research("anything");
    await off.idle();
    expect(off.c.getState().events.at(-1)).toMatchObject({ type: "failed", message: "Web search needs a Based server." });

    const { c, idle, host } = setup();
    c.send("Write a packing list");
    await idle();
    const r = await c.saveAnswerAsPage(1);
    expect(r.title).toBe("Write a packing list");
    expect(r.id).toBeTruthy();
    expect(JSON.stringify(await host.handle({ op: "tool", name: "read_page", input: { id: r.id! } }))).toContain("A1: Write a packing list");
    const earlier = await c.saveAnswerAsPage(1, "The earlier version");
    expect(JSON.stringify(await host.handle({ op: "tool", name: "read_page", input: { id: earlier.id! } }))).toContain("The earlier version");
  });

  it("Skills als Vorlagen im Slash-Menü, Skill-Entwurf und /remember", () => {
    const items = skillCommands([{ id: "s1", name: "Weekly Review", description: "Review my week", enabled: true }, { id: "s2", name: "Off", description: "", enabled: false }, { id: "s3", name: "new", description: "clashes with a command" }]);
    expect(items.map((i) => i.name)).toEqual(["weekly-review"]);
    expect(filterChatCommands("week", items)[0]?.skill?.id).toBe("s1");
    expect(parseChatCommand("/research best CRM")).toEqual({ name: "research", arg: "best CRM" });
    expect(parseChatCommand("/remember I prefer short answers")).toEqual({ name: "remember", arg: "I prefer short answers" });
    expect(parseSkillDraft('Here: {"name":"Packing list","description":"For trips","instructions":"1. Ask where"}', "x")).toEqual({ name: "Packing list", description: "For trips", body: "1. Ask where" });
    expect(parseSkillDraft("Just do it well.", "Write a packing list for Rome")).toEqual({ name: "Write a packing list", description: "", body: "Just do it well." });
    // Beispiele in der Anleitung behalten ihren Zaun; der um das Ganze zählt nicht.
    const steps = "Answer like this:\n```json\n{\"a\": 1}\n```";
    expect(parseSkillDraft("```json\n" + JSON.stringify({ name: "Rates", description: "", instructions: steps }) + "\n```", "x").body).toBe(steps);
    // Die Tastatur am Telefon schreibt den ersten Buchstaben groß.
    expect(parseChatCommand("/Rename Trip")).toEqual({ name: "rename", arg: "Trip" });
    expect(memoryTitle("I prefer short answers in German, always.")).toBe("I prefer short answers in German…");
    expect(memoryTitle("Call me Eli.")).toBe("Call me Eli");
  });
});

it("runs a command however it is capitalized", () => {
  expect(parseChatCommand("/Rename Trip Plan")).toEqual({ name: "rename", arg: "Trip Plan" });
  expect(parseChatCommand("/NEW")).toEqual({ name: "new", arg: "" });
  expect(parseChatCommand("/Etc/hosts is broken")).toBeUndefined();
});
