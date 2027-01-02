// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, describe, expect, it, vi } from "vitest";
import { addCompanyPolicySource, AgentStore, localBackend, ModelEngine, resultAcceptance, TaskRunner, type AIProvider, type ChatMessage } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { ServerAgents } from "../src/agent-engine.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { Scheduler } from "../src/scheduler.js";
import { get, startApp } from "./helpers.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => { for (const fn of cleanups.splice(0)) await fn(); });

const answer = { actions: [{ type: "answer", text: "Ready" }] };
const spawn = { actions: [{ type: "spawn_agent", title: "Layout", instructions: "Draw a draft" }] };
const review = { assessment: "Draft available.", next: "Confirm the image." };

function fixture(...replies: (object | Error)[]) {
  const persistence = new MemoryPersistence();
  const db = openNodeDatabase(":memory:");
  cleanups.push(() => db.close());
  const seen: ChatMessage[][] = [];
  const provider: AIProvider = {
    id: "fake", displayName: "fake", models: ["m"],
    async stream(messages, opts) {
      seen.push(messages);
      if (opts.tools.length) throw new Error("Unexpected tools");
      const reply = replies.shift();
      if (!reply || reply instanceof Error) throw reply ?? new Error("Unexpected call");
      const content = JSON.stringify(reply);
      opts.onEvent?.({ type: "textDelta", text: content });
      return { message: { role: "assistant", content }, usage: { inputTokens: 110, outputTokens: 20 }, thinking: "" };
    },
  };
  const projectModel = new ModelEngine({ provider, model: "m" });
  const open = () => {
    const store = new WorkspaceStore({ node: "a", persistence });
    const a = new AgentStore(store);
    const ledger = new EffectLedger(db);
    const scheduler = new Scheduler(store, { ledger, projectModel });
    const web = new TaskRunner({ backend: localBackend(a), engine: () => projectModel });
    return { store, a, scheduler, web };
  };
  const base = open();
  const projectID = base.a.createProject("Site", { goal: "Publish a bilingual site" }).id;
  const submit = () => base.a.createTask("Plan the site", { projectID }).id;
  const enable = () => base.a.updateProject(projectID, { backgroundTasks: true, autoReview: true });
  return { ...base, open, projectID, enable, submit, seen, projectModel };
}

describe("Server-owned project planning", () => {
  it("requires explicit model selection without fallback; the status endpoint requires owner credentials", async () => {
    const { store, projectModel } = fixture();
    const config = { BASED_ANTHROPIC_API_KEY: "fake" };
    const choose = (model: string) => new ServerAgents(store, { env: { ...config, BASED_PROJECT_MODEL: model } }).projectModel();
    expect(choose("")).toBeUndefined();
    expect(choose("chatgpt/auto")).toBeUndefined();
    expect(choose("openai/other")).toBeUndefined();
    expect(choose("anthropic/selected")?.label).toBe("anthropic/selected");
    const app = await startApp({ projectModel });
    cleanups.push(() => app.close());
    expect((await get(app.url + "/agents/v1/background", {})).status).toBe(401);
    expect((await get(app.url + "/agents/v1/background")).body).toMatchObject({ enabled: true, model: "fake/m" });
  });

  it.each([{ providers: [] }, { models: ["fake/other"] }, { monthlyBudgetEUR: 0 }])(
    "rechecks workspace rules after reservation and before the planner receives the request (%j)", async changed => {
      const s = fixture(answer);
      s.enable();
      const id = s.submit();
      let revoked = false;
      cleanups.push(addCompanyPolicySource(() => ({ v: 1, execution: revoked ? changed : { monthlyBudgetEUR: 10 } }), s.store));
      const stop = s.store.observe(() => {
        if (s.a.runs().some(run => run.data.budgetHold)) revoked = true;
      });
      cleanups.push(stop);
      await s.scheduler.cycle();
      expect(revoked).toBe(true);
      expect(s.seen).toHaveLength(0);
      expect(s.a.task(id).data.state).toBe("failed");
      expect(s.a.runs().some(run => run.data.budgetHold)).toBe(false);
      stop();
      revoked = false;
      await s.web.retry(id);
      await s.scheduler.cycle();
      expect(s.seen).toHaveLength(1);
      expect(s.a.task(id).data.state).toBe("done");
    });

  it("starts a new request at once instead of at the next round, and never in a loop", async () => {
    const s = fixture(answer);
    s.scheduler.start();
    cleanups.push(() => s.scheduler.stop());
    s.enable();
    const id = s.submit();
    await vi.waitFor(() => expect(s.a.task(id).data.state).toBe("done"));
    // A failed request waits for a person. Its own notes do not wake the next round.
    const failed = s.submit();
    await vi.waitFor(() => expect(s.seen.length).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 50));
    const calls = s.seen.length;
    await new Promise((r) => setTimeout(r, 100));
    expect(s.a.task(failed).data.state).not.toBe("done");
    expect(s.seen).toHaveLength(calls);
  });

  it("stopping waits for the request in progress, starts nothing after it and leaves it to the next start", async () => {
    const s = fixture(answer);
    s.enable();
    const id = s.submit();
    let entered!: () => void;
    const asked = new Promise<void>((r) => { entered = r; });
    // A provider that reports its own error once it is interrupted.
    const provider: AIProvider = {
      id: "slow", displayName: "slow", models: ["m"],
      stream: (_messages, opts) => new Promise((_resolve, reject) => {
        entered();
        opts.signal?.addEventListener("abort", () => setTimeout(() => reject(new Error("connection closed")), 30));
      }),
    };
    const db = openNodeDatabase(":memory:");
    cleanups.push(() => db.close());
    const scheduler = new Scheduler(s.store, { ledger: new EffectLedger(db), projectModel: new ModelEngine({ provider, model: "m" }) });
    const round = scheduler.cycle();
    await asked;
    await scheduler.stop();
    const { state, lease } = s.a.task(id).data;
    expect({ state, lease: lease ?? undefined }).toEqual({ state: "understanding", lease: undefined });
    const seq = JSON.stringify(s.a.task(id).data);
    await round;
    expect(JSON.stringify(s.a.task(id).data)).toBe(seq);
  });

  it("does not adopt old requests, outside projects, personal examples or unrelated projects", async () => {
    const s = fixture(answer);
    const old = s.submit();
    s.a.createProject("Private medical project");
    s.a.addExample({ input: "Personal note", correction: "Do not send" });
    s.enable();
    const id = s.submit();
    await Promise.all([s.scheduler.cycle(), s.scheduler.cycle()]);
    expect(s.a.task(old).data.state).toBe("received");
    expect(s.a.task(id).data).toMatchObject({ state: "done", answer: "Ready" });
    expect(s.seen).toHaveLength(1);
    expect(JSON.stringify(s.seen)).toContain("Publish a bilingual site");
    expect(JSON.stringify(s.seen)).not.toMatch(/Private medical project|Personal note/);
  });

  it("resumes a server assignment, waits for confirmation, reviews after a restart and never bills a web runner", async () => {
    const s = fixture(spawn, review);
    s.enable();
    const id = s.submit();
    await s.web.resume();
    expect(s.seen).toHaveLength(0);
    await s.scheduler.cycle();
    expect(s.a.task(id).data.state).toBe("proposal");
    await s.web.confirm(id);
    expect(s.a.task(id).data.state).toBe("executing");
    const next = s.open();
    await next.scheduler.cycle();
    expect(next.a.task(id).data.state).toBe("delegated");
    const step = next.a.task(id).data.delegatedRunIDs![0]!;
    expect(next.a.claimRun(step, "browser")).toBe(false);
    expect(next.a.claimRun(step, "server")).toBe(true);
    next.a.updateRun(step, { status: "done", result: "Draft ready" });
    const last = s.open();
    await last.scheduler.cycle();
    expect(last.a.task(id).data).toMatchObject({ state: "question", goalReview: { state: "complete" } });
    expect(last.a.task(id).data.question?.text).toContain("Confirm the image.");
    await last.web.answer(id, "Mark complete", resultAcceptance(last.a.task(id).data));
    await last.scheduler.cycle();
    expect(last.a.task(id).data.state).toBe("done");
    expect(s.seen).toHaveLength(2);
    expect(last.a.task(id).data.usage?.inputTokens).toBe(220);
  });

  it("hands review back to the user when the workspace withdraws model access after reservation", async () => {
    const s = fixture(spawn, review);
    s.enable();
    const id = s.submit();
    await s.scheduler.cycle();
    await s.web.confirm(id);
    await s.scheduler.cycle();
    const step = s.a.task(id).data.delegatedRunIDs![0]!;
    expect(s.a.claimRun(step, "server")).toBe(true);
    s.a.updateRun(step, { status: "done", result: "Draft ready" });
    let revoked = false;
    cleanups.push(addCompanyPolicySource(() => ({ v: 1, execution: { monthlyBudgetEUR: 10, models: revoked ? [] : ["fake/m"] } }), s.store));
    cleanups.push(s.store.observe(() => {
      if (s.a.runs().some(run => run.data.budgetHold)) revoked = true;
    }));
    await s.scheduler.cycle();
    expect(revoked).toBe(true);
    expect(s.seen).toHaveLength(1);
    expect(s.a.task(id).data.goalReview?.state).toBe("manual");
    expect(s.a.runs().some(run => run.data.budgetHold)).toBe(false);
  });

  it("rejects duplicate delivery after restoring a pre-call task snapshot, allows an explicit retry", async () => {
    const s = fixture(answer, answer);
    s.enable();
    const id = s.submit();
    const snapshot = s.a.task(id).data;
    await s.scheduler.cycle();
    s.store.transact("Replay", (tx) => tx.update(id, (b) => {
      (b.props as { task: unknown }).task = snapshot;
    }));
    const restored = s.open();
    await restored.scheduler.cycle();
    expect(s.seen).toHaveLength(1);
    expect(restored.a.task(id).data.state).toBe("failed");
    await restored.web.retry(id);
    await restored.scheduler.cycle();
    expect(s.seen).toHaveLength(2);
    expect(restored.a.task(id).data.state).toBe("done");
  });

  it("respects project revocation, budget and permissions before or after planning", async () => {
    const s = fixture(spawn);
    s.enable();
    const id = s.submit();
    for (const patch of [{ backgroundTasks: false }, { backgroundTasks: true, status: "paused" as const },
      { status: "active" as const, budgetEUR: 0 }, { budgetEUR: 1, permissions: "deny based.background_tasks" }]) {
      s.a.updateProject(s.projectID, patch);
      await s.scheduler.cycle();
    }
    expect(s.seen).toHaveLength(0);
    s.a.updateProject(s.projectID, { permissions: "" });
    await s.scheduler.cycle();
    expect(s.a.task(id).data.state).toBe("proposal");
    await s.web.confirm(id);
    s.a.updateProject(s.projectID, { permissions: "deny based.spawn_agent" });
    await s.scheduler.cycle();
    expect(s.a.task(id).data.state).toBe("failed");
    expect(s.a.runs()).toHaveLength(1);
  });

  it("does not send requests or repeat uncertain calls when no engine or failed provider", async () => {
    const s = fixture(new Error("Network unavailable"));
    s.enable();
    const id = s.submit();
    await new Scheduler(s.store).cycle();
    expect(s.seen).toHaveLength(0);
    await s.scheduler.cycle();
    await s.scheduler.cycle();
    expect(s.a.task(id).data.state).toBe("failed");
    expect(s.seen).toHaveLength(1);
  });
});
