// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail-Werkzeuge in Läufen auf dem Server (docs/mail.md, „Für Chat und Agenten“): ein Lauf über einen API-Anbieter
// liest die Mail dieses Servers (`mail_list`). `mail_send` wartet auf eine Antwort der App.
// Das Modell ist eine Attrappe (Antworten im Format der Anthropic-API).
import { afterEach, describe, expect, it } from "vitest";
import { AgentRunner, AgentStore, ChatStore, listRecords, MAIN_AGENT_ID, RUN_TYPE, type RunData } from "@based/brain";
import { plainText } from "@based/core";
import { ServerAgents } from "../src/agent-engine.js";
import { expectReceipt } from "./approval-receipt.js";
import { storeRunBackend } from "../src/scheduler.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { MailTransportError } from "../src/mail/transport.js";
import { post, startApp } from "./helpers.js";
import { reviewPrompt } from "@based/brain/mail";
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
function model(script: ((sent: string[]) => Response)[]) {
  const bodies: string[] = [];
  const fetch = async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(String(init?.body ?? ""));
    return (script[bodies.length - 1] ?? (() => say("Done.")))(bodies);
  };
  return { bodies, fetch: fetch as unknown as NonNullable<ConstructorParameters<typeof ServerAgents>[1]["fetch"]> };
}

async function server(script: ((sent: string[]) => Response)[], mail: boolean, raw?: Buffer) {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.com", subject: "Offer for the workshop", text: "Here is the offer." });
  if (raw) await box.appendRaw("INBOX", raw);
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
  // Selbst im freiesten Modus bleibt `mail_send` eine Frage.
  agents.saveMain((d) => { d.permissions = { mode: "free", rules: "" }; });
  agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "Mail", instructions: "Look at my mail." });
  await app.scheduler.cycle();
  await until(() => listRecords<RunData>(app.sync.store, RUN_TYPE).find((r) => ["done", "failed", "needsYou"].includes(r.data.status)), "run to finish or wait");
  return { app, transport, box, bodies: m.bodies, run: listRecords<RunData>(app.sync.store, RUN_TYPE)[0]! };
}

/** Ein PDF mit einer Zeile Text je Seite. */
function pdf(lines: string[]): Buffer {
  const kids = lines.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${lines.length} /MediaBox [0 0 595 842] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...lines.flatMap((line, i) => {
      const draw = `BT /F1 12 Tf 72 720 Td (${line}) Tj ET`;
      return [`<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`];
    })];
  let out = "%PDF-1.4\n";
  const offsets = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out);
}

describe("Mail-Werkzeuge in Läufen auf dem Server", () => {
  it("ein Lauf liest den Text eines PDF-Anhangs, als fremden Inhalt gekennzeichnet", async () => {
    const raw = Buffer.from(["From: Ann <ann@example.org>", `To: ${ME}`, "Subject: Invoice", "Message-ID: <inv@example.org>", "Date: Fri, 11 Dec 2026 10:00:00 +0000", "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="mix"', "", "--mix", "Content-Type: text/plain", "", "See attached.", "--mix", 'Content-Type: application/pdf; name="Invoice.pdf"',
      'Content-Disposition: attachment; filename="Invoice.pdf"', "Content-Transfer-Encoding: base64", "", pdf(["Total 4200 EUR", "Due in January"]).toString("base64"), "--mix--", ""].join("\r\n"));
    const { bodies, run } = await server([
      () => callTool("t1", "mail_list", { query: "Invoice" }),
      (sent) => callTool("t2", "mail_read", { id: /(t[0-9a-f]{8,}[\w-]*)/.exec(sent.at(-1)!.slice(sent.at(-1)!.lastIndexOf("tool_result")))?.[1] ?? "missing", attachment: "Invoice.pdf" }),
      () => say("4200 EUR."),
    ], true, raw);
    expect(run.data).toMatchObject({ status: "done", result: "4200 EUR." });
    const answer = bodies[2]!.slice(bodies[2]!.lastIndexOf("tool_result"));
    expect(answer).toMatch(/PDF with 2 pages.*<untrusted_email.*Total 4200 EUR.*Due in January/s);
  });

  it("mail_send wartet und gilt nach der Freigabe nur einmal, auch bei doppeltem Klick und mehreren Takten", async () => {
    const input = { to: "boss@example.com", subject: "Offer", text: "Please pay." };
    const { box, bodies, run, app } = await server([
      () => callTool("t1", "mail_list", {}),
      () => callTool("t2", "mail_send", input),
      sent => {
        expectReceipt(sent.at(-1)!, "t2", `Sent from ${ME} to ${input.to}, subject “${input.subject}”.`);
        return callTool("t3", "mail_send", input);
      },
    ], true);
    expect(run.data).toMatchObject({ status: "needsYou", approval: { callID: "t2", name: "mail_send", arguments: input, server: expect.any(String) } });
    expect(bodies).toHaveLength(2);
    // dem Modell angeboten und ausgeführt: das Ergebnis von mail_list nennt die zugestellte Mail
    expect(bodies[0]).toContain('"mail_list"');
    expect(bodies[1]).toContain("Offer for the workshop");
    expect(box.sent).toHaveLength(0);
    const agents = new AgentStore(app.sync.store);
    const client = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(app.sync.store)), engine: () => undefined });
    await client.tick();
    client.approve(run.id, "t2", true);
    client.approve(run.id, "t2", true);
    await until(() => agents.run(run.id)?.data.status === "queued");
    await Promise.all([app.scheduler.cycle(), app.scheduler.cycle()]);
    await until(() => agents.run(run.id)?.data.approval?.callID === "t3");
    expect(agents.run(run.id)?.data).toMatchObject({ status: "needsYou", approval: { name: "mail_send", arguments: input } });
    expect(agents.run(run.id)?.data.approval?.server).not.toBe(run.data.approval!.server);
    expect(bodies[2]).toContain("Offer for the workshop");
    expect(bodies[2]).toContain("approved mail_send");
    expect(box.sent).toHaveLength(1);
    expect(agents.run(run.id)?.data.resume).toBeUndefined();
    await app.scheduler.cycle();
    expect(bodies).toHaveLength(3);
    expect(box.sent).toHaveLength(1);
  });

  it("SMTP-Timeout ist kein Erfolg und löst keine automatische Wiederholung aus", async () => {
    const input = { to: "team@example.com", subject: "Offer", text: "Offer requested." };
    const { transport, run, app } = await server([
      () => callTool("t1", "mail_send", input),
      () => callTool("t2", "mail_send", input),
      () => say("Sent successfully."),
    ], true);
    let sends = 0;
    transport.fail = (step) => {
      if (step !== "send") return;
      sends++;
      return new MailTransportError("timeout", "smtp");
    };
    const agents = new AgentStore(app.sync.store);
    const client = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(app.sync.store)), engine: () => undefined });
    await client.tick();
    client.approve(run.id, "t1", true);
    await until(() => agents.run(run.id)?.data.status === "queued");
    await app.scheduler.runner!.start(run.id);
    await app.scheduler.cycle();
    expect(agents.run(run.id)?.data).toMatchObject({ status: "failed", result: expect.stringContaining("no confirmed result") });
    expect(sends).toBe(1);
  });

  // Abnahme Runde 2 (22. 12. 2026): mit „Ask before edits“ fragte der Server je Merksatz. Jetzt eine Freigabe am Ende.
  it("Merksätze eines Server-Laufs: eine Freigabe am Ende, danach genau diese gespeichert, Ergebnis bleibt", async () => {
    const m = model([
      () => callTool("t1", "remember", { fact: "Anna sends the workshop offers." }),
      () => callTool("t2", "remember", { fact: "Workshop offers are due on Fridays." }),
      () => say("Read the mail."),
      () => callTool("t3", "remember", { fact: "Not what was approved." }),
      () => callTool("t4", "remember", { fact: "One more, after the approval." }),
      () => say("Saved."),
    ]);
    const now = Date.now();
    const app = await startApp({ nowMillis: () => now, scheduleEvery: false, mail: false,
      agentEngine: (store, ctx) => new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-test" }, fetch: m.fetch, mail: ctx.mail }).engine() });
    apps.push(app);
    const agents = new AgentStore(app.sync.store, () => now);
    agents.saveMain((d) => { d.permissions = { mode: "askEdits", rules: "" }; });
    const run = agents.createRun({ kind: "schedule", status: "queued", agentID: MAIN_AGENT_ID, title: "Mail", instructions: "Look at my mail." });
    await app.scheduler.cycle();
    await until(() => ["done", "failed", "needsYou"].includes(agents.run(run.id)!.data.status), "run to wait");
    expect(agents.run(run.id)!.data).toMatchObject({ status: "needsYou", result: "Read the mail.", approval: { callID: "memories:" + run.id, name: "remember", server: expect.any(String),
      arguments: { facts: [{ fact: "Anna sends the workshop offers." }, { fact: "Workshop offers are due on Fridays." }] } } });
    const titles = () => [...app.sync.store.blocks.values()].map((b) => plainText(b.text ?? [])).filter((t) => /offers|approv/.test(t)).sort();
    expect(titles()).toEqual([]);
    const client = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(app.sync.store)), engine: () => undefined });
    await client.tick();
    client.approve(run.id, "memories:" + run.id, true);
    await until(() => agents.run(run.id)?.data.status === "queued");
    await app.scheduler.cycle();
    await until(() => ["done", "failed", "needsYou"].includes(agents.run(run.id)!.data.status), "run to finish");
    expect(agents.run(run.id)!.data).toMatchObject({ status: "done", result: "Read the mail." });
    expect(agents.run(run.id)!.data.approval).toBeUndefined();
    expect(titles()).toEqual(["Anna sends the workshop offers.", "Workshop offers are due on Fridays."]);
  });

  it("mit `mail: false` bekommt ein Lauf keine Mail-Werkzeuge", async () => {
    const { bodies, run } = await server([() => say("Nothing to do.")], false);
    expect(run.data.status).toBe("done");
    expect(bodies[0]).not.toContain("mail_list");
  });
});

// 25. 12. 2026: „Assign to agent“ an einer Mail gab dem Lauf nur den Auftrag; er wusste nicht, um welche Mail es geht.
it("tells an assigned run which conversation it came from; mail_read opens it by that id", async () => {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.net", subject: "Private subject", text: "The workshop starts on Friday." });
  let source = "";
  const m = model([() => callTool("a", "mail_read", { id: source }), () => say("It starts on Friday.")]);
  const app = await startApp({ scheduleEvery: false, mail: { transport, pollMs: 20, retryMs: 10 },
    agentEngine: (store, ctx) => new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-test" }, fetch: m.fetch, mail: ctx.mail }).engine() });
  apps.push(app);
  await app.mail.addAccount(accountInput());
  await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  const thread = (await app.mail.threads()).threads[0]!;
  const result = await post(app.url + "/mail/v1/delegate", { accountID: thread.accountId, threadID: thread.id, to: { agentID: MAIN_AGENT_ID }, text: "When does it start?" });
  source = String(result.body!.sourceID);
  const runID = String(result.body!.runID);
  expect(source).toMatch(/^mail:/);
  const agents = new AgentStore(app.sync.store);
  await until(async () => { await app.scheduler.cycle(); return ["done", "failed", "needsYou"].includes(agents.run(runID)!.data.status); }, "run to finish");
  expect(agents.run(runID)!.data).toMatchObject({ status: "done", result: "It starts on Friday." });
  expect(m.bodies[0]).toContain(source);
  expect(m.bodies[0]).not.toMatch(/Private subject|anna@example/);
  expect(m.bodies[1]).toContain("The workshop starts on Friday.");
  // Im Workspace steht die Mail nur im Verlauf des Laufs (was das Werkzeug lieferte), nicht an Aufgabe, Lauf oder Verbindung.
  expect(JSON.stringify([...app.sync.store.blocks.values()].filter((b) => b.type !== "transcriptChunk"))).not.toMatch(/Private subject|anna@example/);
});

it("runs daily reply preparation under the scheduler and blocks attempted sends even in free mode", async () => {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.net", subject: "Question", text: "What should I do next?" });
  let account = "", source = "";
  const m = model([
    () => callTool("a", "mail_list", { account, review: true }),
    () => callTool("b", "mail_send", { account, to: "someone@example.net", subject: "Never", text: "Blocked" }),
    () => callTool("c", "mail_draft", { account, review: true, reply_to: source, text: "What is your deadline?" }),
    () => say("Prepared one reply."),
  ]);
  const app = await startApp({ scheduleEvery: false, mail: { transport, pollMs: 20, retryMs: 10 },
    agentEngine: (store, ctx) => new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-test" }, fetch: m.fetch, mail: ctx.mail }).engine() });
  apps.push(app);
  account = (await app.mail.addAccount(accountInput())).id;
  await until(async () => (await app.mail.accounts())[0]?.state === "connected");
  source = (await app.mail.reviewCandidates(account))[0]!.messageId;
  const agents = new AgentStore(app.sync.store);
  agents.saveMain(d => { d.permissions = { mode: "free", rules: "" }; });
  const schedule = agents.createSchedule("Prepare replies", "daily 08:00", reviewPrompt(account));
  const run = agents.fireRoutine(schedule.id, { kind: "manual" })!;
  await app.scheduler.cycle();
  await until(() => ["done", "failed", "needsYou"].includes(agents.run(run.id)!.data.status));
  expect(agents.run(run.id)!.data.status).toBe("done");
  expect(box.sent).toHaveLength(0);
  expect(m.bodies[2]).toContain("A permission rule blocks this action.");
  expect((await app.mail.reviewBatch(account)).rows[0]?.text).toBe("What is your deadline?");
  expect((await app.mail.accounts())[0]?.replyReviewCount).toBe(1);
});
