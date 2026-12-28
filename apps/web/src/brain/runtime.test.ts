// Agent Brain im Chat: ChatController + echter ChatHost/BrainHost auf einem In-Memory-Store (ohne Worker, ohne DOM).
import { createPage, MemoryPersistence, WorkspaceStore, attachSearchIndex, type JSONValue } from "@based/core";
import { ScriptedEngine, WorkspaceTools, type ChatMeta, type StoredChatEvent, type ToolHost, type ToolPolicy } from "@based/brain";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatController, type ChatBackend } from "../chat/controller.js";
import { BrainHost } from "../worker/brain.js";
import { ChatHost, type ChatLoaded, type ToolCatalog } from "../worker/chat.js";
import type { StoreClient } from "../worker/client.js";
import { BrainClient } from "./client.js";
import { BrainChat } from "./runtime.js";
import { brainEventsByTurn } from "./BrainChatUI.js";
import { BrainSettingsStore } from "./settings.js";

// localStorage für die Einstellungen (Node hat keins).
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};

function setup() {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const search = attachSearchIndex(store);
  const chat = new ChatHost(store, () => search.index);
  const brainHost = new BrainHost(store);
  store.observe((ch) => brainHost.noteChange(ch));
  const call = <T>(a: Parameters<ChatHost["handle"]>[0]) => Promise.resolve(chat.handle(a)).then((r) => structuredClone(r) as T);
  const backend: ChatBackend = {
    chatList: () => call({ op: "list" }),
    chatCreate: (title) => call(title ? { op: "create", title } : { op: "create" }),
    chatLoad: (id) => call<ChatLoaded>({ op: "load", id }),
    chatSave: (id, base, events: StoredChatEvent[], meta?: ChatMeta) => call(meta ? { op: "save", id, base, events, meta } : { op: "save", id, base, events }),
    chatDelete: (id) => call({ op: "delete", id }),
    chatToolSpecs: () => call<ToolCatalog>({ op: "toolSpecs" }),
    chatTool: (name, input: JSONValue) => call({ op: "tool", name, input }),
  };
  const c = new ChatController({ backend, saveEveryMs: 1 });
  const engines: ScriptedEngine[] = [];
  c.setEngineFactory((ctx) => {
    const e = new ScriptedEngine({ script: (req) => [{ text: `Noted: ${req.prompt}` }], tools: ctx.tools, policy: ctx.policy });
    engines.push(e);
    return e;
  });
  const request = (<T>(req: { type: string; action: unknown }) => Promise.resolve(structuredClone(brainHost.handle(req.action as never)) as T)) as StoreClient["request"];
  const settings = new BrainSettingsStore();
  const brain = new BrainChat(new BrainClient({ request }), c, settings, 0);
  brain.install();
  const idle = async () => {
    await new Promise((r) => setTimeout(r, 5));
    for (let i = 0; i < 300 && (c.getState().running || c.getState().waiting.length > 0); i++) await new Promise((r) => setTimeout(r, 2));
    await new Promise((r) => setTimeout(r, 20));
  };
  const saved = () => chat.chats.load(c.getState().chatID!);
  return { store, chat, brainHost, c, brain, settings, engines, idle, saved };
}

const send = (brain: BrainChat, c: ChatController, text: string) => {
  c.send(text, brain.captureSend(text));
  brain.setDraft("");
};

beforeEach(() => mem.clear());

describe("Agent Brain in the chat", () => {
  it("skill chips: routed while typing, swappable; the swapped skill goes into the system prompt and is recorded", async () => {
    const { brainHost, c, brain, settings, engines, idle, saved } = setup();
    brainHost.brain.saveSkill({ name: "weekly-review", description: "Reflect on the past week and plan priorities for next week.", body: "List wins. Pick three priorities." });
    brainHost.brain.saveSkill({ name: "weekly-newsletter", description: "Write the weekly newsletter email for subscribers.", body: "Greeting, links, sign-off." });
    brain.setDraft("Help me do my weekly review and plan priorities");
    // Routing läuft asynchron (Debounce); unter Last reichen feste 10 ms nicht.
    await vi.waitFor(() => expect(brain.getState().chips.map((x) => x.name)).toEqual(["weekly-review"]), { timeout: 2000 });
    const alt = brain.alternatives().find((a) => a.name === "weekly-newsletter")!;
    brain.swapChip(brain.getState().chips[0]!.id, alt);
    expect(brain.getState().chips.map((x) => x.name)).toEqual(["weekly-newsletter"]);
    send(brain, c, "Help me do my weekly review and plan priorities");
    expect(brain.getState().chips).toEqual([]);
    await idle();
    const sys = engines[0]!.requests[0]!.system!;
    expect(sys).toContain("## Skill: weekly-newsletter");
    expect(sys).toContain("Greeting, links, sign-off.");
    expect(sys).not.toContain("## Skill: weekly-review");
    expect(sys).toContain("[[block:");
    const ev = saved().find((e) => e.type === "skills") as unknown as { skills: { name: string }[]; corrected?: boolean };
    expect(ev.skills.map((s) => s.name)).toEqual(["weekly-newsletter"]);
    expect(ev.corrected).toBe(true);
    expect(settings.corrections()).toMatchObject([{ query: "Help me do my weekly review and plan priorities", added: [alt.id] }]);
    expect(settings.corrections()[0]!.removed).toHaveLength(1);
  });

  it("redact: the engine only sees placeholders, the answer shows real values, the turn records the count", async () => {
    const { c, brain, settings, engines, idle, saved } = setup();
    settings.update((s) => ({ ...s, redact: { ...s.redact, enabled: true, names: ["Anna Schmidt"] } }));
    send(brain, c, "Mail Anna Schmidt at anna@example.org about IBAN DE89 3704 0044 0532 0130 00");
    await idle();
    expect(engines[0]!.requests[0]!.prompt).toBe("Mail <PERSON_1> at <EMAIL_1> about IBAN <IBAN_1>");
    const events = saved();
    const text = events.find((e) => e.type === "text") as { text: string };
    expect(text.text).toBe("Noted: Mail Anna Schmidt at anna@example.org about IBAN DE89 3704 0044 0532 0130 00");
    expect(events.find((e) => e.type === "redaction")).toMatchObject({ count: 3, kinds: { PERSON: 1, EMAIL: 1, IBAN: 1 } });
    // Zweiter Turn: der Verlauf wird ebenfalls geschwärzt, dieselben Platzhalter.
    send(brain, c, "And again anna@example.org");
    await idle();
    const req = engines[1]!.requests[0]!;
    expect(req.prompt).toBe("And again <EMAIL_1>");
    expect(JSON.stringify(req.history)).not.toContain("anna@example.org");
  });

  it("redact once from the paste hint, not for local models, warning for CLI engines", async () => {
    const { c, brain, engines, idle } = setup();
    brain.setDraft("Call +49 30 1234567");
    expect(brain.getState().sensitive).toHaveLength(1);
    brain.setRedactOnce(true);
    send(brain, c, "Call +49 30 1234567");
    await idle();
    expect(engines[0]!.requests[0]!.prompt).toBe("Call <PHONE_1>");
    send(brain, c, "Call +49 30 1234567 again");
    await idle();
    // Der Verlauf geht mit raus: was einmal geschwärzt war, bleibt es auch in den nächsten Nachrichten.
    expect(engines[1]!.requests[0]!.prompt).toBe("Call <PHONE_1> again");
    expect(JSON.stringify(engines[1]!.requests[0])).not.toContain("1234567");
  });

  it("a plan agent gets placeholders, and the chat says once that its tools read pages unredacted", async () => {
    const { c, settings } = setup();
    const notices = async (chatID: string, planAgent: boolean) => (await c.hooks.prepare!("Hi", { chatID, reach: "external", planAgent, signal: new AbortController().signal }))?.events?.filter((e) => e.type === "notice").length;
    expect(await notices("a", true)).toBe(0);
    settings.update((s) => ({ ...s, redact: { ...s.redact, enabled: true } }));
    expect(await notices("a", false)).toBe(0);
    expect([await notices("a", true), await notices("a", true), await notices("b", true)]).toEqual([1, 0, 1]);
  });

  it("summarizing and research follow the same redaction as a message", async () => {
    const { c, brain, settings, idle, saved } = setup();
    const mail = "anna@example.org";
    const prompts: string[] = [];
    send(brain, c, "Write to " + mail);
    await idle();
    const answer = (ctx: { tools: ToolHost; policy: ToolPolicy }) => new ScriptedEngine({ script: (req) => { prompts.push(req.prompt); return [{ text: "About " + (/<EMAIL_\d>/.exec(req.prompt)?.[0] ?? "it") }]; }, tools: ctx.tools, policy: ctx.policy });
    c.setEngineFactory(answer);
    settings.update((s) => ({ ...s, redact: { ...s.redact, enabled: false, check: false } }));
    await c.compact();
    expect(prompts.at(-1)).toContain(mail);
    settings.update((s) => ({ ...s, redact: { ...s.redact, enabled: true } }));
    send(brain, c, "And again " + mail);
    await idle();
    settings.update((s) => ({ ...s, redact: { ...s.redact, enabled: false } }));
    // Einmal geschwärzt: beim Zusammenfassen geht es auch ohne den Schalter nicht im Klartext raus.
    await c.compact();
    expect(prompts.at(-1)).toContain("<EMAIL_1>");
    expect(prompts.at(-1)).not.toContain(mail);
    expect(saved().at(-1)).toMatchObject({ type: "compacted", summary: "About " + mail });
    brain.setRedactOnce(true);
    const choice = brain.captureSend("/research " + mail);
    expect(await (await c.maskedWrite({ text: "/research " + mail, choice }))("", mail, new AbortController().signal)).toBe("About " + mail);
    expect(prompts.at(-1)).toBe("<EMAIL_1>");
    await (await c.maskedWrite({ text: "/research " + mail }))("", mail, new AbortController().signal);
    expect(prompts.at(-1)).toBe(mail);
  });

  it("the choice belongs to its message: the same text in a queue goes out as decided each time", async () => {
    const { c, brain, settings, engines, idle } = setup();
    settings.update((s) => ({ ...s, redact: { ...s.redact, check: true } }));
    const text = "Mail anna@example.org";
    const ask = (d: "raw" | "redact") => {
      expect(brain.gate(text, "external")).toBe(false);
      brain.decide(d);
      expect(brain.gate(text, "external")).toBe(true);
      send(brain, c, text);
    };
    ask("raw");
    ask("redact");
    await idle();
    expect(engines.map((e) => e.requests[0]!.prompt)).toEqual([text, "Mail <EMAIL_1>"]);
    // „Send anyway“ gilt für die Angaben dieser Nachricht, nicht für den geschwärzten Verlauf.
    const other = "And bob@example.org?";
    expect(brain.gate(other, "external")).toBe(false);
    brain.decide("raw");
    expect(brain.gate(other, "external")).toBe(true);
    send(brain, c, other);
    await idle();
    expect(engines[2]!.requests[0]!.prompt).toBe(other);
    expect(JSON.stringify(engines[2]!.requests[0]!.history)).not.toContain("anna@example.org");
  });

  it("the choice for one text releases no other: what is typed meanwhile is asked about again", () => {
    const { brain, settings } = setup();
    settings.update((s) => ({ ...s, redact: { ...s.redact, check: true } }));
    expect(brain.gate("Mail anna@example.org", "external")).toBe(false);
    brain.decide("raw");
    expect(brain.gate("Mail bob@example.org", "external")).toBe(false);
    expect(brain.getState().privacyCheck?.text).toBe("Mail bob@example.org");
    // Auch der erste Text ist damit nicht mehr freigegeben: Gefragt wurde zuletzt nach dem anderen.
    expect(brain.gate("Mail anna@example.org", "external")).toBe(false);
  });

  it("the note stays while its text is reported again, and goes once the text changes", () => {
    const { brain, settings } = setup();
    settings.update((s) => ({ ...s, redact: { ...s.redact, check: true } }));
    expect(brain.gate("Mail anna@example.org", "external")).toBe(false);
    brain.setDraft("Mail anna@example.org");
    expect(brain.getState().privacyCheck?.text).toBe("Mail anna@example.org");
    brain.setDraft("Mail bob@example.org");
    expect(brain.getState().privacyCheck).toBeUndefined();
  });

  it("nobody was asked (a local model was picked when sending): an external model gets placeholders", async () => {
    const { c, brain, settings, engines, idle } = setup();
    settings.update((s) => ({ ...s, redact: { ...s.redact, check: true } }));
    expect(brain.gate("Mail anna@example.org", "local")).toBe(true);
    send(brain, c, "Mail anna@example.org");
    await idle();
    expect(engines[0]!.requests[0]!.prompt).toBe("Mail <EMAIL_1>");
  });

  it("writing a redacted answer again stays redacted", async () => {
    const { c, brain, engines, idle } = setup();
    brain.setDraft("Mail anna@example.org");
    brain.setRedactOnce(true);
    send(brain, c, "Mail anna@example.org");
    await idle();
    await c.rewrite(1, "again");
    await idle();
    await c.rewrite(1, "shorter");
    await idle();
    expect(engines).toHaveLength(3);
    for (const e of engines) expect(JSON.stringify(e.requests)).not.toContain("anna@example.org");
  });

  it("a message chosen for redaction stays redacted when preparing it failed and it is sent again after a restart", async () => {
    const { c, brain, engines, idle, saved } = setup();
    const prepare = c.hooks.prepare!;
    c.hooks.prepare = async () => { throw new Error("Worker stopped"); };
    brain.setDraft("Mail anna@example.org");
    brain.setRedactOnce(true);
    send(brain, c, "Mail anna@example.org");
    await idle();
    expect(saved().at(-1)).toMatchObject({ type: "failed" });
    expect([...brainEventsByTurn(saved()).values()].flat(), "nothing was replaced yet, so nothing is claimed").toEqual([]);
    c.hooks.prepare = prepare;
    const id = c.getState().chatID!;
    c.newChat();
    await c.open(id);
    await c.retry();
    await idle();
    expect(engines).toHaveLength(1);
    expect(JSON.stringify(engines[0]!.requests)).not.toContain("anna@example.org");
    expect(saved().filter((e) => e.type === "redaction")).toMatchObject([{ count: 1 }]);
  });

  it("a choice to redact with nothing to hide leaves no mark once the answer is there", async () => {
    const { c, brain, idle, saved } = setup();
    brain.setDraft("Hello there");
    brain.setRedactOnce(true);
    send(brain, c, "Hello there");
    await idle();
    expect(saved().some((e) => e.type === "redaction")).toBe(false);
  });

  it("research follows earlier redaction and records its own for the messages after it", async () => {
    const { c, brain, idle, saved } = setup();
    const mail = "anna@example.org", prompts: string[] = [];
    (c as unknown as { o: { web: unknown } }).o.web = async () => ({ search: async () => [], fetch: async () => { throw new Error("404"); } });
    c.setEngineFactory((ctx) => new ScriptedEngine({ script: (req) => { prompts.push(JSON.stringify([req.prompt, req.history ?? []])); return [{ text: "ok" }]; }, tools: ctx.tools, policy: ctx.policy }));
    brain.setDraft("/research " + mail);
    brain.setRedactOnce(true);
    send(brain, c, "/research " + mail);
    await idle();
    expect(prompts.length).toBeGreaterThan(0);
    expect(saved().filter((e) => e.type === "redaction")).toMatchObject([{ count: 1, kinds: { EMAIL: 1 } }]);
    send(brain, c, "And now?");
    await idle();
    send(brain, c, "/research more about " + mail);
    await idle();
    expect(prompts.join("\n")).not.toContain(mail);
  });

  it("an answer kept from a masked comparison stays masked in follow-ups", async () => {
    const { c, brain, engines, idle } = setup();
    const mail = "anna@example.org";
    await c.acceptComparison(undefined, "Who is " + mail, { model: "m", text: "No idea.", usage: [], ms: 1 }, { count: 1, kinds: { EMAIL: 1 } });
    send(brain, c, "Why not?");
    await idle();
    expect(JSON.stringify(engines[0]!.requests)).not.toContain(mail);
  });

  it("without the names to hide nothing is sent; names loaded before keep working", async () => {
    const { c, brain, settings, engines, idle, saved } = setup();
    settings.update((s) => ({ ...s, redact: { ...s.redact, enabled: true } }));
    const names = vi.spyOn(brain.client, "personNames");
    await idle();
    (brain as unknown as { names: undefined }).names = undefined;
    names.mockRejectedValue(new Error("worker"));
    send(brain, c, "Ask Anna Schmidt");
    await idle();
    expect(engines).toHaveLength(0);
    expect(saved().find((e) => e.type === "failed")).toMatchObject({ message: expect.stringContaining("nothing was sent") });
    names.mockResolvedValueOnce(["Anna Schmidt"]);
    send(brain, c, "Ask Anna Schmidt");
    await idle();
    send(brain, c, "Ask Anna Schmidt again");
    await idle();
    expect(engines.map((e) => e.requests[0]!.prompt)).toEqual(["Ask <PERSON_1>", "Ask <PERSON_1> again"]);
  });

  it("memory suggestions are only saved after confirmation", async () => {
    const { brainHost, c, brain, settings, idle, saved } = setup();
    settings.update((s) => ({ ...s, memories: { suggest: true } }));
    brain.extractor = async () => JSON.stringify({ memories: [{ title: "Coffee", type: "Preference", body: "Drinks espresso, no sugar." }, { title: "Salary", type: "Profile", body: "Earns a lot." }] });
    send(brain, c, "I always drink espresso without sugar, by the way.");
    await idle();
    const suggestions = saved().filter((e) => e.type === "memorySuggestion") as unknown as { id: string; suggestion: { title: string; sensitive: boolean } }[];
    expect(suggestions.map((s) => [s.suggestion.title, s.suggestion.sensitive])).toEqual([["Coffee", false], ["Salary", true]]);
    expect(brainHost.brain.memories()).toEqual([]);
    const { memorySuggestionsOf } = await import("@based/brain");
    const pending = memorySuggestionsOf(c.getState().events);
    await brain.saveMemory(pending[0]!);
    await brain.dismissMemory(pending[1]!);
    expect(brainHost.brain.memories().map((m) => [m.title, m.kind, m.body])).toEqual([["Coffee", "Preference", `Drinks espresso, no sugar.\n\nChat: [Open chat](based://chat/${c.getState().chatID})`]]);
    expect(memorySuggestionsOf(saved()).map((p) => p.state)).toEqual(["saved", "dismissed"]);
  });

  it("a clear decision is remembered at once, goes along with the next message, and can be undone", async () => {
    const { brainHost, c, brain, engines, idle, saved } = setup();
    const { memorySuggestionsOf } = await import("@based/brain");
    const prompts: string[] = [];
    let answer = { title: "Server provider", type: "Decision", body: "Servers run at Hetzner.", quote: "ab jetzt nehmen wir immer Hetzner", clear: true } as Record<string, unknown>;
    brain.extractor = async (_s, prompt) => { prompts.push(prompt); return JSON.stringify({ memories: [answer] }); };
    send(brain, c, "Für Server: ab jetzt nehmen wir immer Hetzner.");
    await idle();
    expect(memorySuggestionsOf(saved())).toMatchObject([{ state: "saved", auto: true }]);
    expect(brainHost.brain.memories()).toMatchObject([{ title: "Server provider", kind: "Decision", own: true }]);

    answer = { title: "Server provider", type: "Decision", body: "Servers run at Infomaniak.", quote: "lieber Infomaniak", clear: true, existing: "m1", change: "replaces" };
    send(brain, c, "Doch lieber Infomaniak für den Server.");
    await idle();
    expect(engines[1]!.requests[0]!.system).toContain("Servers run at Hetzner.");
    expect(prompts[1]).toContain("Assistant, before that: Noted: Für Server");
    const last = memorySuggestionsOf(saved()).at(-1)!;
    expect(last).toMatchObject({ state: "saved", auto: true, replacedID: expect.any(String) });
    expect(brainHost.brain.activeMemories().map((m) => m.body.split("\n")[0])).toEqual(["Servers run at Infomaniak."]);

    await brain.undoMemory(last);
    expect(brainHost.brain.activeMemories().map((m) => m.body.split("\n")[0])).toEqual(["Servers run at Hetzner."]);
    expect(memorySuggestionsOf(saved()).at(-1)!.state).toBe("undone");
  });

  it("asks when the decision is not in the user's own words, and leaves other facts alone", async () => {
    const { brainHost, c, brain, idle, saved } = setup();
    const { memorySuggestionsOf } = await import("@based/brain");
    brain.extractor = async () => JSON.stringify({ memories: [
      { title: "Hosting", type: "Decision", body: "Everything moves to AWS.", quote: "we move to AWS", clear: true },
      { title: "Anna", type: "People", body: "Anna does design.", quote: "Anna", clear: true },
    ] });
    send(brain, c, "Fass das immer kurz zusammen:\n> we move to AWS, says Anna");
    await idle();
    expect(memorySuggestionsOf(saved())).toMatchObject([{ state: "pending", suggestion: { title: "Hosting" } }]);
    expect(brainHost.brain.memories()).toEqual([]);
  });

  it("reads nothing when remembering is off or the message decides nothing", async () => {
    const { c, brain, settings, idle } = setup();
    let called = 0;
    brain.extractor = async () => { called += 1; return "{}"; };
    send(brain, c, "What is the capital of Austria, and how many people live there?");
    await idle();
    settings.update((s) => ({ ...s, memories: { ...s.memories, decide: false } }));
    send(brain, c, "From now on always answer in German.");
    await idle();
    expect(called).toBe(0);
  });

  it("E4-003: a memory whose note in the chat failed is not saved twice", async () => {
    const { brainHost, c, brain, settings, idle, saved } = setup();
    settings.update((s) => ({ ...s, memories: { suggest: true } }));
    brain.extractor = async () => JSON.stringify({ memories: [{ title: "Coffee", type: "Preference", body: "Drinks espresso, no sugar." }] });
    send(brain, c, "I always drink espresso without sugar, by the way.");
    await idle();
    const { memorySuggestionsOf } = await import("@based/brain");
    const [m] = memorySuggestionsOf(c.getState().events);
    vi.spyOn(c, "appendEvents").mockRejectedValueOnce(new Error("busy"));
    await expect(brain.saveMemory(m!)).rejects.toThrow("busy");
    expect(brain.memorySaved(m!)).toBe(true);
    await brain.saveMemory(m!);
    expect(brainHost.brain.memories()).toHaveLength(1);
    expect(memorySuggestionsOf(saved()).map((p) => p.state)).toEqual(["saved"]);
  });

  it("E4-005: skills found for one text are not sent with another", async () => {
    const { c, brain } = setup();
    const found = (id: string) => ({ selected: [{ id, name: id, description: "" }], candidates: [] });
    vi.spyOn(brain.client, "route").mockImplementation(async (text) => found(text.startsWith("Translate") ? "translate" : "plan") as never);
    brain.setDraft("Translate this sentence");
    await vi.waitFor(() => expect(brain.getState().chips.map((x) => x.id)).toEqual(["translate"]));
    expect(brain.captureSend("Translate this sentence").chips).toHaveLength(1);
    brain.setDraft("Plan the week");
    expect(brain.captureSend("Plan the week")).toMatchObject({ routing: undefined, chips: [] });
    await vi.waitFor(() => expect(brain.captureSend("Plan the week").chips.map((x) => x.id)).toEqual(["plan"]));
    // Von Hand Gewähltes bleibt.
    brain.swapChip(undefined, { id: "mine", name: "mine", description: "" });
    brain.setDraft("Plan the week now");
    expect(brain.captureSend("Plan the week now").chips.map((x) => x.id)).toContain("mine");
    expect(c.getState().running).toBe(false);
  });

  it("E4-011: only skills that were loaded are noted, the missing one is named", async () => {
    const { c, brain, idle, saved } = setup();
    vi.spyOn(brain.client, "skillsByID").mockResolvedValue([{ id: "a", name: "Alpha", description: "", body: "Do A.", enabled: true }] as never);
    brain.setDraft("Plan Monday");
    brain.swapChip(undefined, { id: "a", name: "Alpha", description: "" });
    brain.swapChip(undefined, { id: "b", name: "Beta", description: "" });
    send(brain, c, "Plan Monday");
    await idle();
    expect(saved().find((e) => e.type === "skills")).toMatchObject({ skills: [{ id: "a" }] });
    expect(saved().find((e) => e.type === "notice")).toMatchObject({ text: "“Beta” could not be loaded and was not used for this answer." });
  });

  it("E4-012: a source that was missing is looked up again after a while", async () => {
    const { brain } = setup();
    const answers = [null, { pageID: "p", title: "Plan" }];
    const ask = vi.spyOn(brain.client, "resolveCitations").mockImplementation(async ([m]) => ({ [`${m!.kind}:${m!.id}`]: answers.shift() }) as never);
    const text = "See [[page:11111111-1111-4111-8111-111111111111]]";
    const at = vi.spyOn(Date, "now").mockReturnValue(1000);
    brain.resolveCitations([text]);
    await vi.waitFor(() => expect(brain.getState().citations.size).toBe(1));
    brain.resolveCitations([text]);
    expect(ask).toHaveBeenCalledTimes(1);
    at.mockReturnValue(60_000);
    brain.resolveCitations([text]);
    await vi.waitFor(() => expect([...brain.getState().citations.values()][0]).toMatchObject({ title: "Plan" }));
    at.mockRestore();
  });

  it("short messages produce no memory call", async () => {
    const { c, brain, settings, idle, saved } = setup();
    settings.update((s) => ({ ...s, memories: { suggest: true } }));
    let called = 0;
    brain.extractor = async () => { called += 1; return "{}"; };
    send(brain, c, "thanks");
    await idle();
    expect(called).toBe(0);
    expect(saved().some((e) => e.type === "memorySuggestion")).toBe(false);
  });

  it("citations resolve to page, block and snippet; brain tools are offered to the engine", async () => {
    const { store, brainHost } = setup();
    const page = createPage(store, { title: "Budget" });
    new WorkspaceTools(store).callSync("append_markdown", { page_id: page, markdown: "The budget is 5k." });
    const block = store.children("b:" + page)[0]!;
    const r = brainHost.handle({ op: "resolveCitations", markers: [{ kind: "block", id: block }, { kind: "block", id: "nope" }] }) as Record<string, unknown>;
    expect(r[`block:${block}`]).toEqual({ pageID: page, blockID: block, title: "Budget", snippet: "The budget is 5k." });
    expect(r["block:nope"]).toBeNull();
    const tool = (await brainHost.handle({ op: "tool", name: "read_page_blocks", input: { page_id: page } })) as { text: string };
    expect(tool.text).toContain(`[block:${block}]`);
    expect(((await brainHost.handle({ op: "related", pageID: page })) as unknown[]).length).toBe(0);
  });

  it("the Agent Brain can't be trashed through the host guard and repairs itself", async () => {
    const { store, brainHost } = setup();
    const ids = brainHost.brain.ensure();
    expect(brainHost.guardDelete([ids.root]).allowed).toEqual([]);
    const { trashPages } = await import("@based/core");
    trashPages(store, [ids.about]);
    await new Promise((r) => setTimeout(r, 5));
    expect(store.blocks.get(ids.about)!.trashedAt).toBeUndefined();
  });
});
