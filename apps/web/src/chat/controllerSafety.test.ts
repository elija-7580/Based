// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Pläne, Löschen, Anhängen, Zusammenfassen und Modellwahl im Chat – Controller gegen den echten ChatHost.
import { MemoryPersistence, WorkspaceStore, attachSearchIndex, plainText, type JSONValue } from "@based/core";
import { Redactor, ScriptedEngine, type ChatRequest, type ScriptStep, type StoredChatEvent } from "@based/brain";
import { describe, expect, it } from "vitest";
import { ChatHost, type ChatLoaded, type ToolCatalog } from "../worker/chat.js";
import type { AiConfig } from "./aiConfig.js";
import { ChatController, type ChatBackend, type ChatControllerOptions } from "./controller.js";
import { turnOutcome } from "./runtime.js";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 500 && !ok(); i++) await wait(2);
  expect(ok()).toBe(true);
};

function setup(turns: ScriptStep[][], o: { permission?: string; config?: object; options?: Partial<ChatControllerOptions> } = {}) {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const search = attachSearchIndex(store);
  const host = new ChatHost(store, () => search.index);
  const call = <T>(a: Parameters<ChatHost["handle"]>[0]) => Promise.resolve(host.handle(a)).then((r) => structuredClone(r) as T);
  const backend: ChatBackend = {
    chatList: () => call({ op: "list" }),
    chatCreate: () => call({ op: "create" }),
    chatLoad: (id) => call<ChatLoaded>({ op: "load", id }),
    chatSave: (id, base, events, _meta, expectedEvents) => call({ op: "save", id, base, events, ...(expectedEvents === undefined ? {} : { expectedEvents }) }),
    chatDelete: (id) => call({ op: "delete", id }),
    chatToolSpecs: () => call<ToolCatalog>({ op: "toolSpecs" }),
    chatTool: (name, input: JSONValue) => call({ op: "tool", name, input }),
  };
  const settings = { permission: o.permission ?? "askEdits" };
  const config = {
    subscribe: () => () => undefined, getState: () => ({ loaded: true, settings }), serverModel: () => undefined, activeModel: () => undefined,
    modelFor: () => ({ choice: undefined }), isLocal: () => false, needsApproval: () => false, needsDeviceModel: () => false, resetSessions: () => undefined, leavePlan: () => { settings.permission = "askEdits"; }, ...o.config,
  } as unknown as AiConfig;
  const c = new ChatController({ backend, config, saveEveryMs: 1, ...o.options });
  const seen: ChatRequest[] = [];
  if (turns.length) {
    let n = 0;
    c.setEngineFactory((ctx) => {
      const script = turns[Math.min(n++, turns.length - 1)]!;
      return new ScriptedEngine({ script: (r) => { seen.push(r); return script; }, tools: ctx.tools, policy: ctx.policy });
    });
  }
  const idle = async () => {
    await wait(0);
    await until(() => !c.getState().running && c.getState().waiting.length === 0);
    await wait(5);
  };
  const say = async (text: string) => { c.send(text); await idle(); return c.getState().chatID!; };
  const titles = () => [...store.blocks.values()].filter((b) => b.type === "page").map((b) => plainText(b.text));
  return { store, host, backend, c, idle, say, titles, seen, settings };
}

const page = (title: string): ScriptStep => ({ tool: "create_page", input: { title } });
const said = (events: readonly StoredChatEvent[]) => events.filter((e) => e.type === "userMessage" || e.type === "text").map((e) => (e as { text: string }).text);
const types = (events: readonly StoredChatEvent[]) => events.map((e) => e.type);

describe("A plan", () => {
  const plan = (...rest: ScriptStep[][]) => setup([[page("One"), page("Two"), page("Three"), { text: "The plan." }], ...rest], { permission: "plan" });

  it("counts as running, stops on Stop, records what it did and keeps the steps that never began", async () => {
    const { c, backend, say, titles, host, settings } = plan();
    const id = await say("plan it");
    const tool = backend.chatTool;
    let release!: () => void;
    backend.chatTool = async (name, input) => {
      if ((input as { title: string }).title === "Two") await new Promise<void>((r) => { release = r; });
      return tool(name, input);
    };
    const run = c.runPlan();
    await until(() => !!release);
    expect(c.getState()).toMatchObject({ running: true, active: { [id]: "running" }, plan: undefined });
    c.stop();
    await run;
    expect(c.getState().running).toBe(false);
    expect(c.getState().plan?.steps.map((s) => (s.arguments as { title: string }).title)).toEqual(["Three"]);
    const saved = host.chats.load(id);
    expect(saved.filter((e) => e.type === "notice").at(-1)).toMatchObject({ text: "Ran 1 of 3 steps." });
    expect(saved.filter((e) => e.type === "toolResult").at(-1)).toMatchObject({ isError: true, output: expect.stringContaining("Check whether it was done") });
    expect(saved.at(-1)).toMatchObject({ type: "failed", stopped: true });
    expect(settings.permission).toBe("plan");
    release();
    backend.chatTool = tool;
    await c.runPlan();
    expect(titles().filter((t) => t === "One")).toHaveLength(1);
    expect(titles()).toContain("Three");
    expect(c.getState().plan).toBeUndefined();
    expect(host.chats.load(id).at(-1)).toMatchObject({ type: "result", isError: false });
  });

  it("stands in the chat once when its save arrived but the answer to it was lost", async () => {
    const { c, backend, say, host } = plan([{ text: "Next." }]);
    const id = await say("plan it");
    const save = backend.chatSave;
    backend.chatSave = async (...args) => { await save(...args); throw new Error("connection lost"); };
    await c.runPlan();
    backend.chatSave = save;
    await say("next");
    const saved = host.chats.load(id);
    expect(saved.filter((e) => e.type === "notice" && e.text === "Ran the plan: 3 steps.")).toHaveLength(1);
    expect(saved.at(-1)).toMatchObject({ type: "result", isError: false });
  });

  it("stays available when a step cannot even be checked, with the finished steps in the chat", async () => {
    let checks = 0;
    const { c, say, titles, host } = setup([[page("One"), page("Two"), { text: "The plan." }]], {
      permission: "plan", options: { rules: async () => () => { if (++checks === 4) throw new Error("worker gone"); return undefined; } },
    });
    const id = await say("plan it");
    await c.runPlan();
    expect(titles()).toContain("One");
    expect(titles()).not.toContain("Two");
    expect(host.chats.load(id).filter((e) => e.type === "notice").at(-1)).toMatchObject({ text: "Ran 1 of 2 steps. worker gone" });
    expect(c.getState().plan?.steps).toEqual([{ name: "create_page", arguments: { title: "Two" } }]);
    await c.runPlan();
    expect(titles().filter((x) => x === "One" || x === "Two")).toEqual(["One", "Two"]);
  });

  it("is only offered after an answer that finished", async () => {
    const failed = setup([[page("One"), { fail: "overloaded" }]], { permission: "plan" });
    await failed.say("plan it");
    expect(failed.c.getState().plan).toBeUndefined();
    const stopped = setup([[page("One"), { hold: true }]], { permission: "plan" });
    stopped.c.send("plan it");
    await until(() => stopped.c.getState().events.some((e) => e.type === "toolResult"));
    stopped.c.stop();
    await stopped.idle();
    expect(stopped.c.getState().plan).toBeUndefined();
  });

  it("belongs to the latest answer: the next message replaces it", async () => {
    const { c, say } = plan([{ text: "Fine, nothing to do." }]);
    await say("plan it");
    expect(c.getState().plan?.steps).toHaveLength(3);
    await say("actually, leave it");
    expect(c.getState().plan).toBeUndefined();
  });

  it("is still there after visiting another chat, unless its chat went on elsewhere or it was dismissed", async () => {
    const { c, say, host } = plan();
    const id = await say("plan it");
    c.newChat();
    await c.open(id);
    expect(c.getState().plan?.steps).toHaveLength(3);
    c.newChat();
    host.chats.append(id, [{ type: "userMessage", text: "from the phone", at: 1 }]);
    await c.open(id);
    expect(c.getState().plan).toBeUndefined();
    const again = await say("plan it again");
    c.dismissPlan();
    c.newChat();
    await c.open(again);
    expect(c.getState().plan).toBeUndefined();
  });

  it("survives leaving its chat before the history was there, and a history that could not be loaded", async () => {
    const { c, say, backend } = plan();
    const id = await say("plan it");
    const load = backend.chatLoad;
    c.newChat();
    let release!: () => void;
    backend.chatLoad = async (x) => { await new Promise<void>((r) => { release = r; }); return load(x); };
    const early = c.open(id);
    c.newChat();
    release();
    await early;
    backend.chatLoad = async () => { throw new Error("offline"); };
    await c.open(id);
    expect(c.getState().error).toBe("offline");
    c.newChat();
    backend.chatLoad = load;
    await c.open(id);
    expect(c.getState().plan?.steps).toHaveLength(3);
  });

  it("is not offered again when its answer was replaced elsewhere by one of the same length", async () => {
    const { c, say, host } = plan();
    const id = await say("plan it");
    c.newChat();
    const other = host.chats.load(id).map((e) => (e.type === "userMessage" ? { ...e, text: "plan something else", at: 1 } : e));
    host.chats.save(id, 0, other);
    await c.open(id);
    expect(said(c.getState().events)).toContain("plan something else");
    expect(c.getState().plan).toBeUndefined();
  });

  it("whose save went through without an answer keeps what another device added behind it", async () => {
    const { c, backend, say, host } = plan([{ text: "Next." }]);
    const id = await say("plan it");
    const save = backend.chatSave;
    backend.chatSave = async (...args) => { await save(...args); throw new Error("connection lost"); };
    await c.runPlan();
    backend.chatSave = save;
    host.chats.append(id, [{ type: "toolUse", id: "elsewhere", name: "create_page", input: { title: "One" } }, { type: "toolResult", id: "elsewhere", output: "ok", isError: false }]);
    await say("next");
    expect(host.chats.load(id).filter((e) => (e as { id?: string }).id === "elsewhere")).toHaveLength(2);
  });

  it("finished in the background is offered when its chat is opened", async () => {
    const { c, idle } = setup([[page("One"), { wait: 30 }, { text: "The plan." }]], { permission: "plan" });
    c.send("plan it");
    await until(() => c.getState().events.some((e) => e.type === "toolResult"));
    const id = c.getState().chatID!;
    c.newChat();
    await until(() => Object.keys(c.getState().active).length === 0);
    await idle();
    await c.open(id);
    expect(c.getState().plan?.steps).toHaveLength(1);
  });

  it("runs through the connection it was made with, not a later one of the same name", async () => {
    const { c, say } = setup([[{ tool: "crm_add", input: {} }, { text: "The plan." }]], { permission: "plan" });
    const used: string[] = [];
    const account = (name: string) => () => ({ specs: [{ name: "crm_add", description: "x", inputSchema: { type: "object" as const } }], isWrite: () => true, call: async () => { used.push(name); return { text: "ok", isError: false }; } });
    c.hooks = { tools: account("reviewed") };
    await say("plan it");
    c.hooks = { tools: account("other") };
    await c.runPlan();
    expect(used).toEqual(["reviewed"]);
  });

  it("is kept when the tools cannot be loaded, and they load on the next try", async () => {
    const { c, backend, say, titles } = plan();
    const id = await say("plan it");
    const specs = backend.chatToolSpecs, steps = c.getState().plan!.steps;
    const inner = c as unknown as { catalog: undefined; patch(s: object, p: object): void; slot: object };
    inner.catalog = undefined;
    inner.patch(inner.slot, { plan: { chatID: id, steps } });
    backend.chatToolSpecs = async () => { throw new Error("worker gone"); };
    await c.runPlan();
    expect(c.getState().plan?.steps).toHaveLength(3);
    expect(c.getState().error).toContain("nothing was changed");
    backend.chatToolSpecs = specs;
    await c.runPlan();
    expect(titles()).toEqual(expect.arrayContaining(["One", "Two", "Three"]));
  });
});

describe("Deleting a chat", () => {
  it("ends the answer first, and nothing writes to the chat afterwards", async () => {
    const { c, backend, idle } = setup([[{ text: "One." }, { hold: true }]]);
    c.send("first");
    await until(() => c.getState().events.some((e) => e.type === "text"));
    const id = c.getState().chatID!, order: string[] = [];
    const save = backend.chatSave, del = backend.chatDelete;
    backend.chatSave = async (...a) => { order.push("save"); return save(...a); };
    backend.chatDelete = async (x) => { order.push("delete"); return del(x); };
    const { step } = await c.remove(id);
    await idle();
    await wait(20);
    expect(step).toBeTruthy();
    expect(order.at(-1)).toBe("delete");
    expect(order).toContain("save");
  });

  it("C03-7, C03-8: a side request to a provider that hangs ends with Stop", async () => {
    let signal: AbortSignal | undefined;
    const provider = { stream: (_m: unknown, o: { signal?: AbortSignal }) => { signal = o.signal; return new Promise(() => undefined); } };
    const { c } = setup([[]], { config: { provider: async () => provider } });
    const stop = new AbortController();
    const side = (c as unknown as { complete(s: string, p: string, choice: object, prep: undefined, stopped: AbortSignal): Promise<string> })
      .complete("s", "p", { ref: "p/m", model: "m", kind: "openai" }, undefined, stop.signal);
    await until(() => !!signal);
    expect(signal!.aborted).toBe(false);
    stop.abort();
    await expect(side).rejects.toThrow("stopped");
    expect(signal!.aborted).toBe(true);
  });

  it("does not wait forever for an answer that ignores Stop, and drops what it still says", async () => {
    const { c, backend, host } = setup([[]]);
    let finish!: () => void;
    c.setEngineFactory(() => ({ label: "t", async *run() { yield { type: "text", text: "One." }; await new Promise<void>((r) => { finish = r; }); yield { type: "text", text: "Late." }; } }));
    c.send("first");
    await until(() => !!finish);
    const id = c.getState().chatID!;
    await c.remove(id);
    expect(host.chats.get(id)).toBeUndefined();
    let late = 0;
    const save = backend.chatSave;
    backend.chatSave = async (...a) => { late += 1; return save(...a); };
    finish();
    await wait(20);
    expect(late).toBe(0);
    expect(c.getState()).toMatchObject({ error: undefined, active: {} });
  });

  it("that fails keeps the waiting messages, and they go on", async () => {
    const { c, backend, host, idle } = setup([[{ text: "One." }, { hold: true }], [{ text: "Two." }], [{ text: "Three." }]]);
    c.send("first");
    await until(() => c.getState().events.some((e) => e.type === "text"));
    const id = c.getState().chatID!;
    c.send("second");
    c.send("third");
    backend.chatDelete = async () => { throw new Error("worker gone"); };
    await expect(c.remove(id)).rejects.toThrow("worker gone");
    await idle();
    expect(said(host.chats.load(id))).toEqual(["first", "One.", "second", "Two.", "third", "Three."]);
  });

  it("holds back a new message until it is certain: it goes on when the chat stays, and never starts when it is gone", async () => {
    for (const fails of [true, false]) {
      const { c, backend, host, idle, say, seen } = setup([[{ text: "One." }], [{ text: "Two." }]]);
      const id = await say("first");
      const del = backend.chatDelete;
      let decide!: () => void;
      backend.chatDelete = async (x) => { await new Promise<void>((r) => { decide = r; }); if (fails) throw new Error("worker gone"); return del(x); };
      const removing = c.remove(id).catch(() => undefined);
      await until(() => !!decide);
      c.send("second");
      await expect(c.rewrite(1, "again")).resolves.toBeUndefined();
      await wait(20);
      expect(seen).toHaveLength(1);
      decide();
      await removing;
      await idle();
      expect(seen).toHaveLength(fails ? 2 : 1);
      if (fails) expect(said(host.chats.load(id))).toEqual(["first", "One.", "second", "Two."]);
      else expect(host.chats.get(id)).toBeUndefined();
      expect(c.getState()).toMatchObject({ running: false, error: undefined });
    }
  });

  it("keeps its plan when it fails, and the plan does not run meanwhile", async () => {
    const { c, backend, say, titles } = setup([[page("One"), { text: "The plan." }]], { permission: "plan" });
    const id = await say("plan it");
    let fail!: () => void;
    backend.chatDelete = async () => { await new Promise<void>((r) => { fail = r; }); throw new Error("worker gone"); };
    const removing = c.remove(id).catch(() => undefined);
    await until(() => !!fail);
    await c.runPlan();
    expect(titles()).not.toContain("One");
    fail();
    await removing;
    await c.runPlan();
    expect(titles()).toContain("One");
  });

  it("stops summarizing it", async () => {
    const { c, host, say } = setup([[{ text: "One." }]]);
    const id = await say("first");
    let signal: AbortSignal | undefined, answer!: (s: string) => void;
    c.maskedWrite = async () => async (_s, _p, sig) => { signal = sig; return new Promise<string>((r) => { answer = r; }); };
    const compacting = c.compact();
    await until(() => !!signal);
    await c.remove(id);
    expect(signal!.aborted).toBe(true);
    answer("Summary");
    await expect(compacting).rejects.toThrow("Summarizing was stopped.");
    expect(host.chats.get(id)).toBeUndefined();
  });
});

describe("The history stays complete", () => {
  it("a message after a failed load brings the history back, for the model and on screen", async () => {
    const { c, backend, say, idle, seen } = setup([[{ text: "One." }], [{ text: "Two." }]]);
    const id = await say("first");
    c.newChat();
    const load = backend.chatLoad;
    backend.chatLoad = async () => { throw new Error("busy"); };
    await c.open(id);
    expect(c.getState().error).toBe("busy");
    backend.chatLoad = load;
    c.send("second");
    await idle();
    expect(seen.at(-1)!.history?.map((m) => m.content)).toEqual(["first", "One."]);
    expect(said(c.getState().events)).toEqual(["first", "One.", "second", "Two."]);
  });

  it("what is added while an answer is being written stays, after that answer", async () => {
    const { c, host, say, idle } = setup([[{ text: "One." }], [{ text: "Two. " }, { wait: 30 }, { text: "Done." }]]);
    const id = await say("first");
    c.send("second");
    await until(() => said(c.getState().events).includes("Two. "));
    await c.appendEvents([{ type: "memoryDecision", id: "m1", decision: "saved" }]);
    await idle();
    for (const events of [host.chats.load(id), c.getState().events]) {
      const at = types(events).indexOf("memoryDecision");
      expect(at).toBeGreaterThan(types(events).lastIndexOf("result"));
      expect(said(events)).toEqual(["first", "One.", "second", "Two. ", "Done."]);
    }
  });

  it("a chosen comparison and a message sent at the same moment end up in one chat", async () => {
    const { c, host, backend, idle } = setup([[{ text: "Next." }]]);
    const create = backend.chatCreate;
    backend.chatCreate = async () => { await wait(10); return create(); };
    const chosen = c.acceptComparison(undefined, "Compare", { model: "m", text: "Chosen", usage: [], ms: 1 });
    c.send("Continue");
    const id = await chosen;
    await idle();
    expect(host.chats.list()).toHaveLength(1);
    expect(said(host.chats.load(id))).toEqual(["Compare", "Chosen", "Continue", "Next."]);
    expect(said(c.getState().events)).toEqual(["Compare", "Chosen", "Continue", "Next."]);
  });

  it("a comparison that could not be saved leaves no empty chat and can be chosen again", async () => {
    const { c, host, backend } = setup([[{ text: "Next." }]]);
    const save = backend.chatSave, answer = { model: "m", text: "Chosen", usage: [], ms: 1 };
    backend.chatSave = async () => { throw new Error("disk full"); };
    await expect(c.acceptComparison(undefined, "Compare", answer)).rejects.toThrow("disk full");
    expect(host.chats.list()).toEqual([]);
    backend.chatSave = save;
    const id = await c.acceptComparison(undefined, "Compare", answer);
    expect(said(host.chats.load(id))).toEqual(["Compare", "Chosen"]);
  });

  it("a comparison whose save went through without an answer stays, also when more was written behind it", async () => {
    const { c, host, backend, say } = setup([[{ text: "Next." }]]);
    const save = backend.chatSave, answer = { model: "m", text: "Chosen", usage: [], ms: 1 };
    backend.chatSave = async (...a) => { await save(...a); host.chats.append(a[0], [{ type: "memoryDecision", id: "m1", decision: "saved" }]); throw new Error("connection lost"); };
    const id = await c.acceptComparison(undefined, "Compare", answer);
    backend.chatSave = save;
    expect(host.chats.list().map((x) => x.id)).toEqual([id]);
    await say("Continue");
    expect(said(host.chats.load(id))).toEqual(["Compare", "Chosen", "Continue", "Next."]);
    expect(types(host.chats.load(id))).toContain("memoryDecision");
    expect(said(c.getState().events)).toEqual(["Compare", "Chosen", "Continue", "Next."]);
  });

  it("a new chat for a comparison is only removed when it is certainly empty", async () => {
    for (const busy of [true, false]) {
      const { c, host, backend } = setup([[]]);
      const load = backend.chatLoad;
      backend.chatSave = async (id) => {
        if (!busy) host.chats.append(id, [{ type: "userMessage", text: "from the phone", at: 1 }]);
        throw new Error("connection lost");
      };
      if (busy) backend.chatLoad = async () => { throw new Error("busy"); };
      await expect(c.acceptComparison(undefined, "Compare", { model: "m", text: "Chosen", usage: [], ms: 1 })).rejects.toThrow("connection lost");
      backend.chatLoad = load;
      expect(host.chats.list()).toHaveLength(1);
    }
  });

  it("Stop while a comparison is being added leaves no trace of it", async () => {
    const { c, host, backend } = setup([[]]);
    const create = backend.chatCreate;
    let go!: () => void;
    backend.chatCreate = async () => { await new Promise<void>((r) => { go = r; }); return create(); };
    const chosen = c.acceptComparison(undefined, "Compare", { model: "m", text: "Chosen", usage: [], ms: 1 });
    const outcome = expect(chosen).rejects.toThrow("Stopped");
    await until(() => !!go);
    c.stop();
    go();
    await outcome;
    expect(host.chats.list()).toEqual([]);
    expect(c.getState()).toMatchObject({ chatID: undefined, events: [], running: false });
  });

  it("what is added just as an answer is being rewritten stays", async () => {
    const { c, host, backend, say, idle } = setup([[{ text: "One." }], [{ text: "New." }]]);
    const id = await say("first");
    const load = backend.chatLoad;
    let go: (() => void) | undefined;
    backend.chatLoad = async (x) => { const loaded = await load(x); if (!go) await new Promise<void>((r) => { go = r; }); return loaded; };
    const rewriting = c.rewrite(1, "again");
    await until(() => !!go);
    const added = c.appendEvents([{ type: "memoryDecision", id: "m1", decision: "saved" }]);
    await wait(10);
    go!();
    await Promise.all([rewriting, added]);
    await idle();
    for (const events of [host.chats.load(id), c.getState().events]) {
      expect(said(events)).toEqual(["first", "New."]);
      expect(types(events).filter((t) => t === "memoryDecision")).toHaveLength(1);
    }
  });

  it("adding something after a failed load brings the history back, for the next message too", async () => {
    const { c, host, backend, say, idle, seen } = setup([[{ text: "One." }], [{ text: "Two." }]]);
    const id = await say("first");
    c.newChat();
    const load = backend.chatLoad;
    backend.chatLoad = async () => { throw new Error("busy"); };
    await c.open(id);
    backend.chatLoad = load;
    await c.appendEvents([{ type: "memoryDecision", id: "m1", decision: "saved" }]);
    expect(said(c.getState().events)).toEqual(["first", "One."]);
    expect(c.getState().error).toBeUndefined();
    c.send("second");
    await idle();
    expect(seen.at(-1)!.history?.map((m) => m.content)).toEqual(["first", "One."]);
    expect(said(host.chats.load(id))).toEqual(["first", "One.", "second", "Two."]);
  });

  it("a long chat is summarized in parts, so no message is left out", async () => {
    const { c, say } = setup([[{ text: "x".repeat(50_000) }]]);
    await say("FIRST question");
    await say("SECOND question");
    const prompts: string[] = [];
    c.maskedWrite = async () => async (_s, prompt) => { prompts.push(prompt); return `Summary ${prompts.length}`; };
    expect(await c.compact()).toBe(2);
    expect(prompts.length).toBeGreaterThan(1);
    expect(prompts.join("")).toContain("FIRST question");
    expect(prompts.join("")).toContain("SECOND question");
    expect(Math.max(...prompts.map((p) => p.length))).toBeLessThan(61_000);
    expect(prompts[1]).toContain("Earlier summary:\nSummary 1");
    expect(c.getState().events.at(-1)).toMatchObject({ type: "compacted", summary: `Summary ${prompts.length}` });
  });

  it("a message too long for one part keeps its speaker and its characters", async () => {
    // Ob das Zeichen genau auf der Grenze liegt, hängt am Namen davor: Eine der beiden Längen trifft sie.
    for (const lead of ["", "x"]) {
      const { c, say } = setup([[{ text: "Read it." }]]);
      await say(lead + "🌱".repeat(40_000));
      const parts: string[] = [];
      c.maskedWrite = async () => async (_s, prompt) => { parts.push(prompt.split("Conversation to summarize:\n\n")[1]!); return "Summary"; };
      await c.compact();
      expect(parts).toHaveLength(2);
      for (const p of parts) {
        expect(p.length).toBeLessThanOrEqual(60_000);
        expect(p).toMatch(/^Person( \(continued\))?: /);
        expect(p, "keine halben Zeichen").not.toMatch(/\p{Surrogate}/u);
      }
      expect(parts.join("").match(/🌱/gu)).toHaveLength(40_000);
      expect(parts[1]).toContain("Based: Read it.");
    }
  });

  it("a save that failed stays reported while the answer goes on, and nothing follows an unsaved answer", async () => {
    const { c, backend, say, idle } = setup([[{ text: "One." }], [{ text: "Two. " }, { wait: 30 }, { text: "Three." }]]);
    await say("first");
    let after = 0;
    c.hooks = { after: async () => { after += 1; return undefined; } };
    backend.chatSave = async () => { throw new Error("disk full"); };
    c.send("second");
    await until(() => c.getState().error !== undefined);
    const errors = new Set<string | undefined>();
    const off = c.subscribe(() => errors.add(c.getState().error));
    await idle();
    off();
    expect([...errors]).toEqual(["Couldn't save this chat: disk full"]);
    expect(after).toBe(0);
  });

  it("regenerating an earlier answer ends the edit of a message that went with it", async () => {
    const { c, say, idle } = setup([[{ text: "One." }], [{ text: "Two." }], [{ text: "New." }], [{ text: "Last." }]]);
    await say("first");
    await say("second");
    c.edit(2);
    await c.rewrite(1, "again");
    await idle();
    expect(c.getState().editing).toBeUndefined();
    await say("third");
    expect(said(c.getState().events)).toEqual(["first", "New.", "third", "Last."]);
  });
});

describe("Which model gets what", () => {
  type Choice = { kind: string; model: string; ref: string };
  const local: Choice = { kind: "openai", model: "local", ref: "local" }, external: Choice = { kind: "openai", model: "external", ref: "external" };

  it("a message that waited for a model on this device is answered there, even if another one is chosen meanwhile", async () => {
    let now = local;
    const asked: string[] = [];
    const { c, idle } = setup([], { config: {
      activeModel: () => now, modelFor: () => ({ choice: now }), isLocal: (m: Choice) => m === local,
      engine: async (m: Choice) => { asked.push(m.ref); return new ScriptedEngine({ script: [{ wait: 20 }, { text: "ok" }] }); },
      provider: async () => { throw new Error("no title"); },
    } });
    c.send("first");
    c.send("private, for the local model");
    now = external;
    c.send("written after the switch");
    await idle();
    expect(asked).toEqual(["local", "local", "external"]);
  });

  it("a message that waited for a model on this device goes nowhere when that model is gone; Retry sends it to the chosen one", async () => {
    let now = local, there = true;
    const asked: string[] = [];
    const { c, idle } = setup([], { config: {
      activeModel: () => now, modelFor: () => ({ choice: now }), isLocal: (m: Choice) => there && m === local,
      engine: async (m: Choice) => { asked.push(m.ref); return new ScriptedEngine({ script: [{ wait: 20 }, { text: "ok" }] }); },
      provider: async () => { throw new Error("no title"); },
    }, options: { web: async () => ({}) as never } });
    c.send("first");
    c.send("private, for the local model");
    c.research("private too");
    await until(() => asked.length === 1);
    now = external;
    there = false;
    await idle();
    expect(asked).toEqual(["local"]);
    const failed = c.getState().events.filter((e) => e.type === "failed");
    expect(failed).toHaveLength(2);
    for (const e of failed) expect(e).toMatchObject({ message: expect.stringContaining("no longer set up") });
    await c.rewrite(2, "again");
    await idle();
    expect(asked).toEqual(["local", "external"]);
  });

  it("the settings' own hiding stays on unless this turn really wrapped the engine", async () => {
    const own: boolean[] = [];
    const plan: Choice = { kind: "claude", model: "auto", ref: "claude/auto" };
    const { c, say } = setup([], { config: {
      activeModel: () => plan, modelFor: () => ({ choice: plan }),
      engine: async (_m: Choice, o: { ownMask?: boolean }) => { own.push(!!o.ownMask); return new ScriptedEngine({ script: [{ fail: "x" }] }); },
    } });
    c.hooks = { prepare: async () => ({ wrapProvider: (p) => p }) };
    await say("one");
    c.hooks = { prepare: async () => ({ wrapEngine: (e) => e }) };
    await say("two");
    expect(own).toEqual([false, true]);
  });

  it("the chat remembers that details are hidden while the answer is still being written", async () => {
    const { c, host, idle } = setup([[{ text: "One." }, { hold: true }], [{ text: "Two." }]]);
    c.hooks = { prepare: async () => ({ wrapEngine: (e) => e, finish: () => [] }) };
    c.send("about Anna");
    await until(() => c.getState().events.some((e) => e.type === "text"));
    await until(() => host.chats.load(c.getState().chatID!).some((e) => e.type === "redaction"));
    c.stop();
    await idle();
    expect(types(host.chats.load(c.getState().chatID!)), "nothing was hidden in the end").not.toContain("redaction");
  });

  it("nothing goes to the model before the chat remembers that details are hidden", async () => {
    const { c, backend, idle, seen } = setup([[{ text: "One." }]]);
    c.hooks = { prepare: async () => ({ wrapEngine: (e) => e, finish: () => [] }) };
    const save = backend.chatSave;
    let go: (() => void) | undefined;
    backend.chatSave = async (...a) => { if (!go && a[2].some((e) => e.type === "redaction")) await new Promise<void>((r) => { go = r; }); return save(...a); };
    c.send("about Anna");
    await until(() => !!go);
    await wait(20);
    expect(seen).toHaveLength(0);
    go!();
    await idle();
    expect(seen).toHaveLength(1);
  });

  it("the preview while writing never shows a placeholder instead of the detail", async () => {
    const { c } = setup([[{ event: { type: "text", text: "Dear Anna, " } }, { event: { type: "text", text: "Dear Anna, write to <EMAIL_7>" } }]]);
    c.hooks = { mask: async () => new Redactor({ names: [] }) };
    const shown: string[] = [];
    const masked = await (c as unknown as { masked(o: object): Promise<{ write: (s: string, p: string, signal: AbortSignal, o: object) => Promise<string> }> }).masked({ redacted: true });
    await expect(masked.write("s", "p", new AbortController().signal, { onText: (t: string) => shown.push(t) })).rejects.toThrow("mixed up details");
    expect(shown).toEqual(["Dear Anna, "]);
  });
});

describe("Actions on an answer", () => {
  it("“Save as page” opens the page that was made, whatever the title says", async () => {
    const { c, store, say } = setup([[{ text: "# Budget (id: old-one)\nNumbers." }]]);
    await say("budget?");
    const { id } = await c.saveAnswerAsPage(1);
    expect(plainText(store.blocks.get(id!)?.text)).toBe("Budget (id: old-one)");
  });

  it("Undo belongs to one step, not to a call id that comes up again, and can be tried again after it failed", async () => {
    const { c, backend } = setup([[]]);
    let broken = true, calls = 0;
    backend.chatUndoTool = async () => { calls += 1; if (broken) throw new Error("worker gone"); return { text: "Undone.", isError: false }; };
    await c.undoTool("s:1");
    expect(c.getState().undone["s:1"]).toEqual({ text: "worker gone", ok: false });
    broken = false;
    await Promise.all([c.undoTool("s:1"), c.undoTool("s:1")]);
    await c.undoTool("s:1");
    expect(calls).toBe(2);
    expect(c.getState().undone).toEqual({ "s:1": { text: "Undone.", ok: true } });
  });

  it("the run record says how the answer ended", () => {
    const text: StoredChatEvent = { type: "text", text: "Hi" };
    expect(turnOutcome([text, { type: "result", text: "Hi", isError: false }])).toEqual({ status: "done" });
    expect(turnOutcome([text, { type: "result", text: "No sources.", isError: true }])).toEqual({ status: "failed", reason: "No sources." });
    expect(turnOutcome([text, { type: "failed", message: "Stopped.", stopped: true }])).toEqual({ status: "cancelled", reason: "Stopped." });
    expect(turnOutcome([text, { type: "failed", message: "overloaded" }])).toMatchObject({ status: "failed" });
    expect(turnOutcome([text])).toMatchObject({ status: "failed" });
  });
});

describe("A chat that went on elsewhere (review 26.12.2026)", () => {
  const elsewhere = (host: ChatHost, id: string, text: string) => {
    const before = host.chats.load(id).length;
    host.handle({ op: "save", id, base: before, events: [{ type: "userMessage", text }, { type: "text", text: "Sure." }, { type: "result", text: "", isError: false }] as StoredChatEvent[] });
  };

  it("the open chat shows it, and the next message includes it", async () => {
    const { c, host, say, seen, backend } = setup([[{ text: "One." }], [{ text: "Two." }]]);
    const id = await say("first");
    elsewhere(host, id, "from the phone");
    c.follow(await backend.chatList());
    await until(() => said(c.getState().events).includes("from the phone"));

    elsewhere(host, id, "and one more");
    await say("second");
    expect(JSON.stringify(seen.at(-1)!.history)).toContain("and one more");
    expect(c.getState().error).toBeUndefined();
    expect(said(host.chats.load(id))).toEqual(["first", "One.", "from the phone", "Sure.", "and one more", "Sure.", "second", "Two."]);
  });
});

describe("Running a plan that sends something out", () => {
  it("asks on a card before that step", async () => {
    const { c, backend, say, titles } = setup([[page("One"), { tool: "trash_forever", input: { ids: ["x"] } }, { text: "The plan." }]], { permission: "plan" });
    const specs = backend.chatToolSpecs, tool = backend.chatTool, ran: string[] = [];
    backend.chatToolSpecs = async () => { const s = await specs(); return { ...s, specs: [...s.specs, { name: "mail_send", description: "", inputSchema: {} }], write: [...s.write, "mail_send"] }; };
    backend.chatTool = async (name, input) => { ran.push(name); return name === "mail_send" ? { text: "sent", isError: false } : tool(name, input); };
    await say("plan it");
    const plan = c.getState().plan!;
    plan.steps.splice(1, plan.steps.length, { name: "mail_send", arguments: { to: "ann@example.org" } });
    const run = c.runPlan();
    await until(() => c.getState().approvals.length === 1);
    expect(titles()).toContain("One");
    expect(ran).not.toContain("mail_send");
    c.answer(c.getState().approvals[0]!.key, false);
    await run;
    expect(ran).not.toContain("mail_send");
  });
});

describe("An answer cut off while a step was running", () => {
  const cut: StoredChatEvent[] = [
    { type: "userMessage", text: "send it", at: 1 },
    { type: "toolUse", id: "call_0", name: "send_mail", input: { to: "ada@example.com", subject: "Plan" } },
  ];

  it("keeps the step on Retry, and the model hears that its result is unknown", async () => {
    const { c, host, backend, idle, seen } = setup([[{ text: "Please check your sent mail." }]]);
    const { id } = await backend.chatCreate();
    host.chats.append(id, cut);
    await c.open(id);
    await c.retry();
    await idle();
    expect(types(host.chats.load(id)).filter((t) => t === "toolUse")).toHaveLength(1);
    expect(JSON.stringify(seen[0])).toContain("no result");
  });
});

it("Waiting messages are reported until they are sent or taken back, also in a chat that had no id yet", async () => {
  const kept = new Map<string, readonly string[]>();
  const { c, backend, idle } = setup([[page("One"), { text: "Done." }]], { permission: "full", options: { keepWaiting: (id, texts) => kept.set(id, texts) } });
  const tool = backend.chatTool, create = backend.chatCreate;
  let release: (() => void) | undefined, made!: () => void;
  backend.chatCreate = async () => { await new Promise<void>((r) => { made = r; }); return create(); };
  backend.chatTool = async (name, input) => { if (!release) await new Promise<void>((r) => { release = r; }); return tool(name, input); };
  c.send("start");
  c.send("first");
  await until(() => !!made);
  made();
  await until(() => !!release);
  const id = c.getState().chatID!;
  expect(kept.get(id)).toEqual(["first"]);
  const second = c.send("second")!;
  expect(kept.get(id)).toEqual(["first", "second"]);
  c.removeQueued(second);
  expect(kept.get(id)).toEqual(["first"]);
  release!();
  await idle();
  expect(kept.get(id)).toEqual([]);
});
