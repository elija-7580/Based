// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, plainText, WorkspaceStore } from "@based/core";
import { describe, expect, it, vi } from "vitest";
import {
  AgentRunner, AgentStore, autoRetry, ChatStore, failureKind, fromMs, INTERRUPTED, INTERRUPTED_SERVER, limitReset, LIMIT_PAUSES, MAIN_AGENT_ID, retryText, retryWaits, ScriptedEngine, TEMPORARY_PAUSES, WorkspaceTools,
  type AgentEngineRequest, type AgentRunBackend, type ChatEngine, type RunData,
} from "../src/index.js";

function setup(engine: (req: AgentEngineRequest) => ChatEngine | undefined, over: { autoRetry?: boolean } = {}) {
  let clock = Date.UTC(2026, 11, 17, 6);
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => fromMs(clock) });
  const agents = new AgentStore(store, () => clock), chats = new ChatStore(store);
  const a = <T>(f: () => T) => Promise.resolve().then(f);
  const backend: AgentRunBackend = {
    runs: () => a(() => agents.runs()), claimRun: (id, o) => a(() => agents.claimRun(id, o)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), projects: () => a(() => agents.projects()), schedules: () => a(() => agents.schedules()),
    claimSchedule: (id, n) => a(() => agents.claimSchedule(id, n)), chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)),
  };
  const runner = new AgentRunner({ backend, engine, owner: "server:a", now: () => clock, autoRetry: true, ...over });
  agents.saveMain((d) => { d.permissions.mode = "free"; });
  const run = agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "Morning Briefing", instructions: "x" });
  return { store, agents, runner, id: run.id, data: () => agents.run(run.id)!.data, later: (s: number) => { clock += s * 1000; }, now: () => clock };
}
const settle = async (runner: AgentRunner) => {
  await new Promise((r) => setTimeout(r, 5)); // der Lauf wird erst nach der Übernahme (async) als aktiv geführt
  await vi.waitFor(() => expect(runner.activeRuns).toEqual([]));
};

describe("Fehlerarten", () => {
  it.each([
    ["HTTP 529: overloaded_error", "temporary"], ["fetch failed", "temporary"], ["too many open sessions", "temporary"], ["Claude Code could not start: exited with code 1", "temporary"],
    ["read ECONNRESET", "temporary"], [INTERRUPTED, "temporary"], [INTERRUPTED_SERVER, "temporary"],
    ["Claude AI usage limit reached|1766000000", "limit"], ["You've hit your limit · resets 3pm", "limit"],
    ["HTTP 429: insufficient_quota", "permanent"], ["HTTP 401: invalid x-api-key", "permanent"], ["HTTP 401: Unauthorized", "permanent"], ["Your credit balance is too low", "permanent"],
    ["Claude subscription login missing or expired. Run `claude` on the server and log in with your Claude account, then retry.", "signIn"],
    ["Internal error: You've hit your limit · resets 9pm (Europe/Zurich)", "limit"], ["Internal error", "temporary"],
    ["Stopped: monthly budget reached", "permanent"], ["Run timed out. Check the last step for completed actions before retrying.", "permanent"], ["Something odd", "permanent"],
  ])("%s → %s", (message, kind) => expect(failureKind(message)).toBe(kind));
});

describe("Läufe wiederholen sich von selbst", () => {
  it("nach Überlast: wartet die Pause ab, meldet nichts als gescheitert und wird fertig", async () => {
    let calls = 0;
    const s = setup(() => new ScriptedEngine({ script: ++calls === 1 ? [{ fail: "HTTP 529: overloaded" }] : [{ text: "Good morning" }] }));
    await s.runner.tick(false);
    await settle(s.runner);
    expect(s.data()).toMatchObject({ status: "queued", autoRetries: 1, result: "HTTP 529: overloaded" });
    expect(s.data().lease).toBeUndefined();
    expect(retryWaits(s.data(), s.now())).toBe(true);
    expect(retryText(s.data())).toMatch(/^Tries again \d\d:\d\d$/);
    await s.runner.tick(false);
    expect(calls).toBe(1);
    s.later(TEMPORARY_PAUSES[0] + 1);
    await s.runner.tick(false);
    await settle(s.runner);
    expect(s.data()).toMatchObject({ status: "done", result: "Good morning" });
    expect(s.data().retryAt).toBeUndefined();
  });

  it("gibt nach allen Pausen auf und meldet den Fehler; „Try again“ beginnt von vorn", async () => {
    const s = setup(() => { throw new Error("fetch failed"); });
    for (const pause of TEMPORARY_PAUSES) {
      await s.runner.tick(false);
      await settle(s.runner);
      expect(s.data().status).toBe("queued");
      s.later(pause + 1);
    }
    await s.runner.tick(false);
    await settle(s.runner);
    expect(s.data()).toMatchObject({ status: "failed", result: "fetch failed", autoRetries: 3 });
    s.agents.retryRun(s.id);
    expect(s.data()).toMatchObject({ status: "queued", retryCount: 1 });
    expect(s.data().autoRetries).toBeUndefined();
  });

  it("nie, sobald ein Schreibwerkzeug begonnen hat", async () => {
    const made: { store?: WorkspaceStore } = {};
    const s = setup(({ policy }) => new ScriptedEngine({ tools: new WorkspaceTools(made.store!), policy,
      script: [{ tool: "create_page", input: { title: "Briefing" } }, { fail: "HTTP 529: overloaded" }] }));
    made.store = s.store;
    await s.runner.tick(false);
    await settle(s.runner);
    expect(s.data()).toMatchObject({ status: "failed", writeAttempt: "create_page" });
    expect([...s.store.blocks.values()].filter((b) => b.type === "page" && plainText(b.text) === "Briefing")).toHaveLength(1);
  });

  it("nicht ohne die Option und nicht bei dauerhaften Fehlern", async () => {
    const off = setup(() => { throw new Error("fetch failed"); }, { autoRetry: false });
    await off.runner.tick(false);
    await settle(off.runner);
    expect(off.data().status).toBe("failed");
    const auth = setup(() => { throw new Error("HTTP 401: invalid x-api-key"); });
    await auth.runner.tick(false);
    await settle(auth.runner);
    expect(auth.data().status).toBe("failed");
  });

  it("Freigaben, Fragen, alte und fremde Läufe bleiben beim Menschen; Kontingente warten länger", () => {
    const now = Date.UTC(2026, 11, 17, 6);
    const base: RunData = { v: 1, kind: "schedule", status: "running", agentID: MAIN_AGENT_ID, title: "x", startedAt: fromMs(now), usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0 };
    expect(autoRetry(base, "HTTP 500: x", now)).toEqual({ retryAt: fromMs(now) + TEMPORARY_PAUSES[0], autoRetries: 1 });
    expect(autoRetry(base, "usage limit reached", now)?.retryAt).toBe(fromMs(now) + LIMIT_PAUSES[0]);
    const approval = { callID: "c", name: "mail_send", arguments: {} };
    for (const d of [{ approval }, { resume: { ...approval, ok: true } }, { external: true }, { kind: "main" as const }, { chatID: "old" }, { startedAt: fromMs(now) - 2 * 86_400 }]) {
      expect(autoRetry({ ...base, ...d }, "HTTP 500: x", now)).toBeUndefined();
    }
  });
});

it("liest, wann sich ein Kontingent wieder füllt", () => {
  const now = Date.UTC(2026, 11, 21, 19, 5); // 20:05 in Zürich
  const text = "Internal error: You've hit your limit · resets 9pm (Europe/Zurich)";
  expect(limitReset(text, now)).toBe(Date.UTC(2026, 11, 21, 20));
  expect(limitReset("resets 6:30am (Europe/Zurich)", now)).toBe(Date.UTC(2026, 11, 22, 5, 30));
  expect(limitReset("resets 12am (America/New_York)", now)).toBe(Date.UTC(2026, 11, 22, 5));
  for (const other of ["resets 9pm", "resets 9pm (Nowhere)", "limit reached"]) expect(limitReset(other, now)).toBeUndefined();
});

it("eine abgelehnte Anmeldung wird einmal nachgeprüft und nennt dann den Weg", async () => {
  const engine: ChatEngine = { label: "Claude plan", modelRef: "claude/auto", async *run() { yield { type: "failed", message: "Authentication required" }; } };
  const s = setup(() => engine);
  await s.runner.tick(false);
  await settle(s.runner);
  expect(s.data()).toMatchObject({ status: "queued", result: expect.stringContaining("login missing or expired") });
  s.later(301);
  await s.runner.tick(false);
  await settle(s.runner);
  expect(s.data()).toMatchObject({ status: "failed", result: expect.stringContaining("log in with your Claude account") });
});

describe("Neustart mitten im Lauf", () => {
  it("beim Beenden wird der Lauf übergeben und läuft beim nächsten Start sofort", async () => {
    let calls = 0;
    const waits: ChatEngine = { label: "slow", async *run(_r, signal) { await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("closed")))); yield { type: "text", text: "" }; } };
    const s = setup(() => (calls++, waits));
    await s.runner.tick(false);
    await vi.waitFor(() => expect(s.data().writeTracking).toBe(true));
    await s.runner.shutdown();
    expect(s.data()).toMatchObject({ status: "queued", result: INTERRUPTED_SERVER, autoRetries: 1 });
    await settle(s.runner);
    expect(s.data().status).toBe("queued");
    await s.runner.tick(false);
    expect(calls).toBe(1);
    expect(retryWaits(s.data(), s.now())).toBe(false);
  });

  it("nach einem Absturz: ohne Schreibversuch neu, mit Schreibversuch gemeldet", async () => {
    for (const write of [false, true]) {
      const s = setup(() => new ScriptedEngine({ script: [{ text: "ok" }] }));
      s.agents.claimRun(s.id, "server:gone");
      s.agents.updateRun(s.id, { writeTracking: true, chatID: "c", ...(write ? { writeAttempt: "mail_send" } : {}) });
      s.later(301);
      await s.runner.tick(false);
      await s.runner.tick(false);
      await settle(s.runner);
      expect(s.data().status).toBe(write ? "failed" : "done");
    }
  });
});
