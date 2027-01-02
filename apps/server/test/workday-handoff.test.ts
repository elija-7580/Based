// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { gunzipSync } from "node:zlib";
import { AgentRunner, AgentStore, ChatStore, localBackend, ModelEngine, resultAcceptance, ScriptedEngine, TaskRunner } from "@based/brain";
import { mailToolHost } from "@based/brain/mail";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import type { RouteContext } from "../src/router.js";
import { storeRunBackend } from "../src/scheduler.js";
import { TOKEN } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

// In-process sync routes with the test owner's identity. No sockets or real accounts.
// The planner, model and mail transport are scripted.
it.each([
  { propertyRecords: false, engine: "scripted" }, { propertyRecords: true, engine: "scripted" },
  { propertyRecords: false, engine: "model" }, { propertyRecords: true, engine: "model" },
])("separates parallel project requests across a planner restart and a lost approval reply ($engine, propertyRecords=$propertyRecords)", async ({ propertyRecords, engine }) => {
  const input = "Tell the studio when to review the cover.";
  const question = "Which day should I suggest?";
  const message = { to: "studio@example.test", subject: "Cover review", text: "Review the cover on Friday." };
  const result = "Friday confirmed.\n\nThe studio received the cover review date.";
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  const receipts: { id: string | undefined; sent: number }[] = [];
  let requests = 0;
  const app = createApp({
    propertyRecords, token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, mail: { transport },
    agentEngine: (_store, { mail }) => ({ policy }) => engine === "model" ? new ModelEngine({
      policy, tools: mailToolHost(mail!), model: "fixture", provider: {
        id: "local", displayName: "Local", models: ["fixture"],
        stream: async messages => {
          requests++;
          for (const m of messages) {
            if (m.role === "tool") receipts.push({ id: m.toolCallID, sent: box.sent.length });
          }
          return {
            message: requests === 1
              ? { role: "assistant", content: "", toolCalls: [{ id: "studio-1", name: "mail_send", arguments: message }] }
              : { role: "assistant", content: result },
            thinking: "", usage: { inputTokens: 2, outputTokens: 1 },
          };
        },
      },
    }) : new ScriptedEngine({
      policy, tools: mailToolHost(mail!), script: [{ tool: "mail_send", input: message }, { text: result }],
    }),
  });
  const server = new AgentStore(app.sync.store);
  const desktop = openNodeDatabase(":memory:"), mobile = openNodeDatabase(":memory:");
  function device(db: typeof desktop, node: string) {
    const { store, persistence } = openWorkspace(db, { node, propertyRecords });
    const agents = new AgentStore(store);
    let loseReply = false;
    const client = new SyncClient(store, persistence, {
      baseURL: "https://based.test", token: TOKEN,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        const route = app.router.routes.find(r => r.method === request.method && r.path === url.pathname);
        if (!route) throw new Error("Missing route " + url.pathname);
        const headers = Object.fromEntries(request.headers);
        const bytes = Buffer.from(await request.arrayBuffer());
        const body = headers["content-encoding"] === "gzip" ? gunzipSync(bytes) : bytes;
        const reply = await route.handler({ url, body, req: { headers }, caller: { kind: "owner" } } as RouteContext);
        if (!reply) throw new Error("Missing response " + url.pathname);
        if (loseReply && reply.status === 200 && url.pathname === "/sync/v2/push") {
          loseReply = false;
          throw new TypeError("Connection lost after push");
        }
        return new Response(reply.jsonText ?? JSON.stringify(reply.json), { status: reply.status });
      },
    });
    const sync = () => client.syncOnce();
    return { agents, sync, loseNextReply: () => { loseReply = true; } };
  }
  const mac = device(desktop, "desktop");
  const phone = device(mobile, "phone");
  const approvals = new AgentRunner({ backend: storeRunBackend(mac.agents, new ChatStore(mac.agents.store)), engine: () => undefined });
  try {
    await app.mail.addAccount(accountInput());
    await until(async () => (await app.mail.accounts())[0]?.state === "connected", "test mailbox");
    const otherProjectID = mac.agents.createProject("Studio").id;
    const projectID = mac.agents.createProject("Studio").id;
    const planner = new TaskRunner({ backend: localBackend(mac.agents), engine: () => new ScriptedEngine({
      script: [{ text: JSON.stringify({ actions: [{ type: "ask", question, options: ["Friday", "Monday"] }] }) }],
    }) });
    const [{ id }, other] = await Promise.all([
      planner.submit(input, { projectID }), planner.submit(input, { projectID: otherProjectID }),
    ]);
    await planner.idle();
    const runID = mac.agents.task(id).data.runID!;
    const otherRunID = mac.agents.task(other.id).data.runID!;
    await mac.sync();
    await phone.sync();
    const received = phone.agents.task(id).data;
    expect(received).toMatchObject({ state: "question", question: { text: question }, projectID, runID });
    expect(phone.agents.task(other.id).data).toMatchObject({ state: "question", question: { text: question }, projectID: otherProjectID, runID: otherRunID });

    // Interrupt planning after the answer was saved. The other project stays usable on the desktop.
    const busy = new ScriptedEngine({ script: [{ hold: true }] });
    const interrupted = new TaskRunner({ backend: localBackend(phone.agents), engine: () => busy });
    const answering = interrupted.answer(id, "Friday", { questionAt: received.updatedAt });
    try {
      await until(() => busy.requests.length, "planner to start");
      const local = new TaskRunner({ backend: localBackend(mac.agents), engine: () => new ScriptedEngine({
        script: [{ text: JSON.stringify({ actions: [{ type: "answer", text: "Monday suggested." }] }) }],
      }) });
      await local.answer(other.id, "Monday", { questionAt: mac.agents.task(other.id).data.updatedAt });
      await mac.sync();
    } finally {
      interrupted.stop();
      await answering;
    }
    const restarted = device(mobile, "phone");
    expect(restarted.agents.task(id).data).toMatchObject({ state: "understanding", answers: ["Friday"], runID });
    expect(restarted.agents.runs().map(r => r.id).sort()).toEqual([runID, otherRunID].sort());
    const delegate = new ScriptedEngine({ script: [{ text: JSON.stringify({ actions: [
      { type: "spawn_agent", title: "Cover review", instructions: message.text, confidence: 1 },
    ] }) }] });
    const resumed = new TaskRunner({ backend: localBackend(restarted.agents), engine: () => delegate });
    await resumed.resume();
    expect(delegate.requests).toHaveLength(1);
    expect(delegate.requests[0]!.prompt).toContain('CURRENT PROJECT: {"id":"' + projectID + '"');
    expect(delegate.requests[0]!.prompt).toContain('ANSWERS TO YOUR QUESTIONS: ["Friday"]');
    const task = restarted.agents.task(id).data;
    expect(task).toMatchObject({ state: "delegated", projectID, runID, delegatedRunIDs: [expect.any(String)] });
    const step = task.delegatedRunIDs![0]!;
    await restarted.sync();
    await app.scheduler.runner!.start(step);
    await mac.sync();
    const approval = mac.agents.run(step)!.data.approval!;
    expect(approval).toMatchObject({ name: "mail_send", arguments: message, server: expect.any(String) });
    expect(box.sent).toHaveLength(0);
    if (engine === "model") {
      expect(approval.callID).toBe("studio-1");
      expect(requests).toBe(1);
    }

    // Drop the reply only once the real push handler has accepted the approval.
    approvals.syncStored(mac.agents.runs());
    expect(await approvals.approve(step, approval.callID, true)).toBe(true);
    expect(await approvals.approve(step, approval.callID, true)).toBe(false);
    mac.loseNextReply();
    await expect(mac.sync()).rejects.toThrow("Connection lost after push");
    expect(server.run(step)!.data.resume?.server).toBe(approval.server);
    await app.scheduler.runner!.start(step);
    expect(server.run(step)!.data).toMatchObject({ status: "done", result });
    await mac.sync();
    await restarted.sync();
    expect(restarted.agents.task(id).data.question?.text).toContain(result);
    await resumed.answer(id, "Mark complete", resultAcceptance(restarted.agents.task(id).data));
    await restarted.sync();
    await mac.sync();
    await app.scheduler.cycle();
    await restarted.sync();
    await mac.sync();

    for (const replica of [server, mac.agents, restarted.agents]) {
      expect(replica.taskRecords()).toHaveLength(2);
      expect(replica.task(id).data).toMatchObject({
        state: "done", input, projectID, runID, answers: ["Friday"], delegatedRunIDs: [step], result: expect.stringContaining(result),
      });
      expect(replica.task(other.id).data).toMatchObject({
        state: "done", input, projectID: otherProjectID, runID: otherRunID, answers: ["Monday"], answer: "Monday suggested.",
      });
      expect(replica.run(otherRunID)!.data).toMatchObject({ taskID: other.id, projectID: otherProjectID, status: "done" });
      expect(replica.runs().map(r => r.id).sort()).toEqual([runID, otherRunID, step].sort());
      for (const key of [runID, step]) {
        const run = replica.run(key)!.data;
        expect(run).toMatchObject({ taskID: id, projectID, status: "done", result: expect.stringContaining(result) });
        expect(run.approval).toBeUndefined();
        expect(run.resume).toBeUndefined();
      }
    }
    if (engine === "model") {
      expect(requests).toBe(2);
      expect(receipts).toEqual([{ id: approval.callID, sent: 1 }]);
    }
    expect(box.sent).toMatchObject([{ to: [message.to] }]);
    expect(box.sent[0]!.raw.toString()).toContain(message.text);
  } finally {
    await approvals.shutdown();
    desktop.close();
    mobile.close();
    await app.close();
  }
});
