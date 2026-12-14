// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail-Werkzeuge in Läufen auf dem Server (docs/mail.md, „Für Chat und Agenten“): ein Lauf über einen API-Anbieter
// liest die Mail dieses Servers (`mail_list`); `mail_send` wartet auf eine Freigabe. Das Modell ist eine Attrappe (Antworten im Format der Anthropic-API).
import { afterEach, describe, expect, it } from "vitest";
import { storeRunBackend } from "../src/scheduler.js";
import { AgentRunner, ChatStore, AgentStore, listRecords, MAIN_AGENT_ID, RUN_TYPE, type RunData } from "@based/brain";
import { ServerAgents } from "../src/agent-engine.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

const sse = (events: object[]) => new Response(events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const start = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } };
const end = (stop: string) => [{ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 1 } }, { type: "message_stop" }];
const callTool = (id: string, name: string, input: object) => sse([start,
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name, input: {} } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  { type: "content_block_stop", index: 0 }, ...end("tool_use")]);
const say = (text: string) => sse([start,
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  { type: "content_block_stop", index: 0 }, ...end("end_turn")]);

/** Modell-Attrappe: gibt die Antworten der Reihe nach und merkt sich, was Based geschickt hat. */
function model(script: (() => Response)[]) {
  const bodies: string[] = [];
  const fetch = async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(String(init?.body ?? ""));
    return (script[bodies.length - 1] ?? (() => say("Done.")))();
  };
  return { bodies, fetch: fetch as unknown as NonNullable<ConstructorParameters<typeof ServerAgents>[1]["fetch"]> };
}

async function server(script: (() => Response)[], mail: boolean) {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.com", subject: "Offer for the workshop", text: "Here is the offer." });
  const m = model(script);
  const now = Date.now();
  const app = await startApp({ nowMillis: () => now, scheduleEvery: false, mail: mail ? { transport, pollMs: 20, retryMs: 10 } : false,
    agentEngine: (store, ctx) => new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-test" }, fetch: m.fetch, mail: ctx.mail }).engine() });
  apps.push(app);
  if (mail) {
    await app.mail.addAccount(accountInput());
    await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  }
  const agents = new AgentStore(app.sync.store, () => now);
  // Selbst im freiesten Modus bleibt `mail_send` eine Frage – und auf dem Server gibt es niemanden, der antwortet.
  agents.saveMain((d) => { d.permissions = { mode: "free", rules: "" }; });
  agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "Mail", instructions: "Look at my mail." });
  await app.scheduler.cycle();
  await until(() => listRecords<RunData>(app.sync.store, RUN_TYPE).find((r) => r.data.status === "done" || r.data.status === "failed" || r.data.status === "needsYou"), "run to end");
  return { app, box, bodies: m.bodies, run: listRecords<RunData>(app.sync.store, RUN_TYPE)[0]! };
}

describe("Mail-Werkzeuge in Läufen auf dem Server", () => {
  it("ein Lauf liest mit mail_list die Mail des Servers; mail_send wartet auf Freigabe und nichts geht hinaus", async () => {
    const { app, box, bodies, run } = await server([
      () => callTool("t1", "mail_list", {}),
      () => callTool("t2", "mail_send", { to: "boss@example.com", subject: "Offer", text: "Please pay." }),
      () => callTool("t2", "mail_send", { to: "other@example.com", subject: "Offer", text: "Please pay." }),
    ], true);
    expect(run.data).toMatchObject({ status: "needsYou", approval: { name: "mail_send", arguments: { to: "boss@example.com" } } });
    expect(bodies).toHaveLength(2);
    // dem Modell angeboten und ausgeführt: das Ergebnis von mail_list nennt die zugestellte Mail
    expect(bodies[0]).toContain('"mail_list"');
    expect(bodies[1]).toContain("Offer for the workshop");
    expect(box.sent).toHaveLength(0);
    const agents = new AgentStore(app.sync.store);
    const client = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(app.sync.store)), serverOwnsRuns: () => true, engine: () => undefined });
    client.syncStored(agents.runs());
    client.approve(run.id, run.data.approval!.callID, true);
    await until(() => agents.run(run.id)?.data.status === "queued", "approval");
    await app.scheduler.cycle();
    await until(() => agents.run(run.id)?.data.status === "needsYou", "changed recipient needs another approval");
    const changed = agents.run(run.id)!.data.approval!;
    expect(changed.arguments).toMatchObject({ to: "other@example.com" });
    expect(changed.callID).not.toBe(run.data.approval!.callID);
    client.syncStored(agents.runs());
    client.approve(run.id, changed.callID, false);
    await until(() => agents.run(run.id)?.data.status === "failed", "declined");
    expect(agents.run(run.id)?.data.result).toContain("declined mail_send");
    expect(box.sent).toHaveLength(0);
  });

  it("sends one fixture message after exact approval even with duplicate decisions and scheduler ticks", async () => {
    const input = { to: "team@example.com", subject: "Audit", text: "Synthetic only" };
    const { app, box, run } = await server([
      () => callTool("ask", "mail_send", input),
      () => callTool("send", "mail_send", input),
      () => say("Sent."),
    ], true);
    expect(box.sent).toHaveLength(0);
    const agents = new AgentStore(app.sync.store);
    const client = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(app.sync.store)), serverOwnsRuns: () => true, engine: () => undefined });
    client.syncStored(agents.runs());
    for (let i = 0; i < 2; i++) client.approve(run.id, run.data.approval!.callID, true);
    await until(() => agents.run(run.id)?.data.status === "queued", "approval");
    await Promise.all([app.scheduler.cycle(), app.scheduler.cycle()]);
    await until(() => agents.run(run.id)?.data.status === "done", "delivery");
    await app.scheduler.cycle();
    expect(box.sent).toHaveLength(1);
  });

  it("mit `mail: false` bekommt ein Lauf keine Mail-Werkzeuge", async () => {
    const { bodies, run } = await server([() => say("Nothing to do.")], false);
    expect(run.data.status).toBe("done");
    expect(bodies[0]).not.toContain("mail_list");
  });
});
