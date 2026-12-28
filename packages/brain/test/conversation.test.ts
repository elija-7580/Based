// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Das eine Gespräch mit dem Hauptagenten (agents/conversation.ts).
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AgentRunner, AgentStore, BACKGROUND_TASKS_MAX, ChatStore, CONVERSATION_SYSTEM, conversationEntries, conversationHistory, fromMs, isConversationTurn, MAIN_AGENT_ID,
  ScriptedEngine, type AgentRunBackend, type ChatEngine, type ChatRequest, type ScriptStep,
} from "../src/index.js";
import { WorkspaceTools } from "../src/tools.js";

type Script = (prompt: string, request: ChatRequest) => readonly ScriptStep[];

function setup(script: Script, opts: { concurrency?: number } = {}) {
  let ms = Date.UTC(2026, 11, 28, 8);
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => fromMs((ms += 1)) });
  const agents = new AgentStore(store, () => ms), chats = new ChatStore(store), tools = new WorkspaceTools(store);
  const a = async <T>(f: () => T) => f();
  const requests: ChatRequest[] = [];
  const backend: AgentRunBackend = {
    runs: () => a(() => agents.runs()), run: (id) => a(() => agents.run(id)), claimRun: (id, o) => a(() => agents.claimRun(id, o)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), agents: () => a(() => agents.agents()), projects: () => a(() => agents.projects()),
    schedules: () => a(() => agents.schedules()), claimSchedule: () => a(() => false),
    chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)), chatLoad: (id) => a(() => chats.load(id)),
    contextPack: (id) => a(() => agents.contextPack(id)), conversation: () => a(() => agents.conversation()),
  };
  const runner = new AgentRunner({
    backend, now: () => ms, autoRetry: true, ...opts,
    engine: ({ runID, policy }): ChatEngine => {
      const e = new ScriptedEngine({ script: (r) => { requests.push(r); return script(r.prompt, r); }, tools: tools.host(runID), policy });
      return e;
    },
  });
  const idle = async () => {
    for (let i = 0, quiet = 0; i < 400; i++) {
      const before = requests.length;
      await runner.tick(false);
      await new Promise((r) => setTimeout(r, 1));
      quiet = runner.activeRuns.length || requests.length > before ? 0 : quiet + 1;
      if (quiet > 2) return;
    }
    throw new Error("still running");
  };
  return { store, agents, chats, tools, runner, requests, idle, pass: (d: number) => { ms += d; } };
}

describe("Gespräch mit dem Hauptagenten", () => {
  it("jede Nachricht ist ein Lauf; die nächste kennt, was davor gesagt wurde", async () => {
    const t = setup((p) => [{ text: p === "My dog is called Pixel." ? "Nice name." : "Pixel." }]);
    const one = t.agents.say("  My dog is called Pixel. ");
    expect(one.data).toMatchObject({ kind: "chat", status: "queued", agentID: MAIN_AGENT_ID, conversation: "main", instructions: "My dog is called Pixel." });
    await t.idle();
    t.agents.say("What is my dog called?", { context: "The user has the page “Dogs” open." });
    await t.idle();
    expect(t.agents.conversation().map((e) => e.kind === "turn" && [e.run.data.instructions, e.run.data.result])).toEqual([
      ["My dog is called Pixel.", "Nice name."], ["What is my dog called?", "Pixel."],
    ]);
    const [first, second] = t.requests;
    expect(first!.system).toContain(CONVERSATION_SYSTEM);
    expect(first!.history).toBeUndefined();
    expect(second!.system).toContain("“Dogs” open");
    expect(second!.history).toEqual([{ role: "user", content: "My dog is called Pixel." }, { role: "assistant", content: "Nice name." }]);
    // Im Transkript steht die Nachricht als Nachricht des Nutzers, nicht als Auftrag an einen Agenten.
    const chat = t.chats.load(t.agents.run(one.id)!.data.chatID!);
    expect(chat[0]).toMatchObject({ type: "userMessage", text: "My dog is called Pixel." });
    expect(chat[0]).not.toHaveProperty("agentPrompt");
  });

  it("dieselbe Kennung zweimal gesendet ergibt eine Nachricht; leere gibt es nicht", () => {
    const t = setup(() => []);
    const id = t.agents.say("Hello").id;
    expect(t.agents.say("Hello", { id }).id).toBe(id);
    expect(t.agents.runs()).toHaveLength(1);
    expect(() => t.agents.say("  ")).toThrow("Write a message first.");
  });

  it("antwortet der Reihe nach, auch über zwei Geräte, und wartet nicht auf Hintergrundarbeit", async () => {
    const t = setup((p) => (p.startsWith("Long") ? [{ hold: true }] : [{ wait: 5 }, { text: "ok" }]));
    t.agents.assign({ agentID: MAIN_AGENT_ID }, "Long A");
    t.agents.assign({ agentID: MAIN_AGENT_ID }, "Long B");
    await t.runner.tick(false);
    expect(t.runner.activeRuns).toHaveLength(2);
    const a = t.agents.say("one"), b = t.agents.say("two");
    await t.runner.tick(false);
    expect(t.runner.activeRuns).toHaveLength(3);
    expect(t.agents.run(a.id)!.data.status).toBe("running");
    // Ein zweites Gerät bekommt die nächste Nachricht nicht, solange die erste beantwortet wird.
    expect(t.agents.claimRun(b.id, "other-device")).toBe(false);
    expect(t.agents.run(b.id)!.data.status).toBe("queued");
    await new Promise((r) => setTimeout(r, 40));
    expect(t.agents.run(a.id)!.data).toMatchObject({ status: "done", result: "ok" });
    await t.runner.tick(false);
    await new Promise((r) => setTimeout(r, 40));
    expect(t.agents.run(b.id)!.data).toMatchObject({ status: "done", result: "ok" });
    t.runner.activeRuns.forEach((id) => t.runner.cancel(id));
  });

  it("gibt größere Arbeit in den Hintergrund; das Ergebnis steht danach im Gespräch und im Verlauf", async () => {
    const t = setup((p) => p === "Compare three note apps" ? [{ tool: "start_background_task", input: { task: "Compare note apps A, B and C", title: "Compare note apps" } }, { text: "I'm now comparing them in the background." }]
      : p.startsWith("Compare note apps") ? [{ text: "A wins.\n\n" + "x".repeat(600) }] : [{ text: "A." }]);
    const turn = t.agents.say("Compare three note apps");
    await t.idle();
    const task = t.agents.runs().find((r) => r.data.kind === "subagent")!;
    expect(task.data).toMatchObject({ parentID: turn.id, conversation: "main", title: "Compare note apps", status: "done", agentID: MAIN_AGENT_ID });
    expect(task.data.result!.length).toBeGreaterThan(600); // nicht auf eine Zeile gekürzt
    // Eine Ankündigung ist hier eine ganze Antwort: der Lauf geht nicht noch einmal los.
    expect(t.agents.run(turn.id)!.data.result).toBe("I'm now comparing them in the background.");
    expect(t.requests).toHaveLength(2);
    expect(t.agents.conversation().map((e) => e.kind)).toEqual(["turn", "background"]);
    t.agents.say("Which one wins?");
    await t.idle();
    const said = JSON.stringify(t.requests.at(-1)!.history);
    expect(said).toContain("Background task “Compare note apps” finished");
    expect(said).toContain("A wins.");
  });

  it("Aufträge im Hintergrund gibt es nur im Gespräch und nicht beliebig viele", async () => {
    const t = setup(() => []);
    const plain = t.agents.assign({ agentID: MAIN_AGENT_ID }, "x");
    t.agents.claimRun(plain.id, "w");
    expect(await t.tools.callForRun(plain.id, "start_background_task", { task: "y" })).toMatchObject({ isError: true });
    expect(await t.tools.call("start_background_task", { task: "y" })).toMatchObject({ isError: true });
    const turn = t.agents.say("go");
    t.agents.claimRun(turn.id, "w");
    for (let i = 0; i < BACKGROUND_TASKS_MAX; i++) expect((await t.tools.callForRun(turn.id, "start_background_task", { task: "part " + i })).isError).toBe(false);
    expect((await t.tools.callForRun(turn.id, "start_background_task", { task: "one more" })).text).toContain("already started");
    expect((await t.tools.callForRun(turn.id, "start_background_task", { task: "z", agent: "Nobody" })).text).toContain("No agent named");
  });

  it("ein Auftrag aus einem offenen Projekt gehört zu diesem Projekt", async () => {
    const t = setup(() => []);
    const project = t.agents.createProject("Reservations", { goal: "Take reservations online" });
    const turn = t.agents.say("go", { context: `project id: ${project.id}` });
    t.agents.claimRun(turn.id, "w");
    expect((await t.tools.callForRun(turn.id, "start_background_task", { task: "Draft the mail", project_id: project.id })).isError).toBe(false);
    expect(t.agents.runs().find((r) => r.data.parentID === turn.id)?.data).toMatchObject({ projectID: project.id, conversation: "main" });
    expect(await t.tools.callForRun(turn.id, "start_background_task", { task: "x", project_id: "nope" })).toMatchObject({ isError: true });
  });

  it("schreibt nach den Regeln des Nutzers, nach fremdem Text nur mit Rückfrage", async () => {
    const t = setup((p) => [{ tool: "create_page", input: { title: p } }, { text: "Created." }]);
    t.agents.saveMain((d) => { d.permissions.mode = "free"; });
    t.agents.say("Plan A");
    await t.idle();
    const titles = () => JSON.stringify(t.tools.callSync("list_pages", {}));
    expect(titles()).toContain("Plan A");
    const next = t.agents.say("Plan B");
    t.agents.updateRun(next.id, { foreign: true });
    await t.runner.tick(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(t.agents.run(next.id)!.data).toMatchObject({ status: "needsYou", approval: { name: "create_page" } });
    expect(titles()).not.toContain("Plan B");
    await t.runner.approve(next.id, t.agents.run(next.id)!.data.approval!.callID, true);
    await t.idle();
    expect(titles()).toContain("Plan B");
  });

  it("fremder Text im Verlauf gilt auch für die nächste Antwort", async () => {
    const t = setup(() => [{ text: "ok" }]);
    const mail = t.agents.say("Read my mail");
    t.agents.updateRun(mail.id, { foreign: true });
    await t.idle();
    const next = t.agents.say("And now?");
    await t.idle();
    expect(t.agents.run(next.id)!.data.foreign).toBe(true);
  });

  it("wiederholt eine Nachricht nach einem kurzen Ausfall von selbst und lässt sich von Hand wiederholen", async () => {
    let fail = "HTTP 503 overloaded";
    const t = setup(() => (fail ? [{ fail }] : [{ text: "back" }]));
    const turn = t.agents.say("Hello?");
    await t.idle();
    expect(t.agents.run(turn.id)!.data).toMatchObject({ status: "queued", autoRetries: 1 });
    fail = "Something permanent";
    t.pass(61_000);
    await t.idle();
    expect(t.agents.run(turn.id)!.data).toMatchObject({ status: "failed", result: "Something permanent" });
    fail = "";
    expect(t.agents.retryRun(turn.id)!.data.status).toBe("queued");
    await t.idle();
    expect(t.agents.run(turn.id)!.data).toMatchObject({ status: "done", result: "back" });
  });

  it("ein langes Gespräch: der Verlauf bleibt begrenzt, die Übersicht behält ihre Läufe", async () => {
    const t = setup(() => []);
    for (let i = 0; i < 80; i++) {
      const r = t.agents.say(`message ${i} ` + "y".repeat(1000));
      t.agents.updateRun(r.id, { status: "done", result: "answer " + i });
    }
    const work = t.agents.assign({ agentID: MAIN_AGENT_ID }, "work");
    const last = t.agents.say("last");
    const { messages } = await conversationHistory(t.agents.conversation(), last.id);
    expect(JSON.stringify(messages).length).toBeLessThan(45_000);
    expect(messages.at(-1)).toEqual({ role: "assistant", content: "answer 79" });
    const snap = t.agents.snapshot();
    expect(snap.runs.filter((r) => isConversationTurn(r.data)).length).toBeLessThan(80);
    expect(snap.runs.some((r) => r.id === work.id)).toBe(true);
    expect(t.agents.conversation()).toHaveLength(81);
  });

  it("Aufträge von Home ohne Projekt gehören dazu, die eines Projekts nicht", () => {
    const t = setup(() => []);
    const p = t.agents.createProject("Launch");
    t.agents.createTask("Plan the week");
    t.agents.createTask("Plan the launch", { projectID: p.id });
    expect(conversationEntries(t.agents.runs(), t.agents.tasks()).map((e) => e.kind === "request" && e.task.data.input)).toEqual(["Plan the week"]);
  });
});
