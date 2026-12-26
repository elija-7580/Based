// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail über MCP (docs/mcp.md, „Email and calendar“): Ein MCP-Client wie Claude Code sieht die Mail-Werkzeuge, sobald
// am Server ein Konto verbunden ist, liest damit die Mail und legt Entwürfe an. `mail_send` geht nie direkt hinaus:
// es wird eine Rückfrage im Eingang von Based; erst nach „Allow“ (hier: wie aus der App, ohne eigene Werkzeuge)
// sendet der Server.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";
import { AgentStore, answerToolRequest, listRecords, RUN_TYPE, type RunData } from "@based/brain";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { externalRequestTitle, requestPreview } from "../src/mcp.js";
import { startApp, TOKEN } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
const textOf = (r: unknown) => (r as ToolResult).content.map((c) => c.text).join("\n");

let cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

async function setup(withAccount: boolean) {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.com", subject: "Offer for the workshop", text: "Here is the offer.", messageId: "<o1@example.com>" });
  const app = await startApp({ scheduleEvery: false, mail: { transport, pollMs: 20, retryMs: 10 } });
  cleanup.push(() => app.close());
  if (withAccount) {
    await app.mail.addAccount(accountInput());
    await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  }
  const client = new Client({ name: "claude-code", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
  cleanup.push(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as ToolResult;
  return { app, box, client, call };
}

describe("Mail über MCP", () => {
  it("ohne verbundenes Konto keine Mail-Werkzeuge in der Liste", async () => {
    const { client } = await setup(false);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).not.toContain("mail_list");
    expect(names).not.toContain("calendar_list");
  });

  // Die CLI liest die Liste nur beim Start: ohne das fehlten einem laufenden Chat die Werkzeuge nach dem Verbinden.
  it("eigene Chats kennen die Mail-Werkzeuge auch ohne Konto und hören, dass keines verbunden ist", async () => {
    const { app } = await setup(false);
    const chat = new Client({ name: "chat", version: "1" });
    await chat.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/mcp?connections=chat`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
    cleanup.push(() => chat.close());
    expect((await chat.listTools()).tools.map((t) => t.name)).toContain("mail_list");
    expect(textOf(await chat.callTool({ name: "mail_list", arguments: {} }))).toContain("No mail account is connected");
  });

  it("liest mit Konto und sendet erst nach Zustimmung im Eingang", async () => {
    const { app, box, client, call } = await setup(true);
    const tools = (await client.listTools()).tools;
    const send = tools.find((t) => t.name === "mail_send");
    expect(send?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(tools.find((t) => t.name === "mail_list")?.annotations).toMatchObject({ readOnlyHint: true });

    const list = await call("mail_list");
    expect(list.isError).toBeFalsy();
    expect(textOf(list)).toContain("Offer for the workshop");

    const asked = await call("mail_send", { to: "boss@example.com", subject: "Offer", text: "Here it is." });
    expect(asked.isError).toBeFalsy();
    expect(textOf(asked)).toContain("Asked the user");
    expect(box.sent).toHaveLength(0);
    const request = listRecords<RunData>(app.sync.store, RUN_TYPE).find((r) => r.data.kind === "request")!;
    expect(request.data).toMatchObject({ status: "needsYou", title: "Send email to boss@example.com: “Offer”" });

    // „Allow“ aus der App (die App selbst hat kein mail_send): der Server sendet.
    expect(answerToolRequest(app.sync.store, request.id, true)).toContain("server");
    await until(() => box.sent.length === 1, "mail sent");
    const done = await until(() => listRecords<RunData>(app.sync.store, RUN_TYPE).find((r) => r.id === request.id && r.data.status === "done"), "request done");
    expect(done.data.resume ?? null).toBeNull();
    expect(Buffer.from(box.sent[0]!.raw).toString("utf8")).toContain("Subject: Offer");
  });

  it("eine Antwort steht mit Empfänger und Betreff in der Rückfrage, eine spätere Mail der Unterhaltung ändert daran nichts", async () => {
    const { app, box, call } = await setup(true);
    const thread = (await app.mail.threads({})).threads[0]!;
    await call("mail_send", { reply_to: thread.id, text: "Fine." });
    const request = listRecords<RunData>(app.sync.store, RUN_TYPE).find((r) => r.data.kind === "request")!;
    expect(request.data.approval?.arguments).toEqual({ account: ME, to: "anna@example.com", subject: "Re: Offer for the workshop", text: "Fine.", reply_to: thread.messageIds.at(-1) });
    await box.deliver({ from: "eve@example.net", subject: "Re: Offer for the workshop", text: "Me instead.", inReplyTo: "<o1@example.com>", date: Date.now() + 1000 });
    await until(async () => (await app.mail.threads({})).threads.find((t) => t.id === thread.id)?.count === 2, "second mail in the conversation");
    answerToolRequest(app.sync.store, request.id, true);
    await until(() => box.sent.length === 1, "mail sent");
    const sent = Buffer.from(box.sent[0]!.raw).toString("utf8");
    expect(sent).toContain("anna@example.com");
    expect(sent).not.toContain("eve@example.net");
  });

  it("asks for an explicit ask rule on mail writes and checks denial again at execution", async () => {
    const { app, box, call } = await setup(true);
    const agents = new AgentStore(app.sync.store);
    agents.saveMain(d => { d.permissions.rules = "ask based.mail_*"; });
    const args = { to: "ada@example.org", subject: "Review", text: "Draft." };
    const draft = await call("mail_draft", args);
    expect(textOf(draft)).toContain("Asked the user");
    answerToolRequest(app.sync.store, agents.runs().find(r => r.data.approval?.name === "mail_draft")!.id, false);
    const send = await call("mail_send", args);
    expect(textOf(send)).toContain("Asked the user");
    const id = agents.runs().find(r => r.data.approval?.name === "mail_send")!.id;
    agents.saveMain(d => { d.permissions.rules = "deny based.mail_send"; });
    answerToolRequest(app.sync.store, id, true);
    await until(() => agents.run(id)?.data.status === "failed");
    expect(box.sent).toHaveLength(0);
  });

  it("abgelehnt: nichts geht hinaus", async () => {
    const { app, box, call } = await setup(true);
    await call("mail_send", { to: "boss@example.com", subject: "No", text: "No." });
    const request = listRecords<RunData>(app.sync.store, RUN_TYPE).find((r) => r.data.kind === "request")!;
    answerToolRequest(app.sync.store, request.id, false);
    await new Promise((r) => setTimeout(r, 150));
    expect(box.sent).toHaveLength(0);
  });

  it("Überschrift der Rückfrage", () => {
    expect(externalRequestTitle("mail_send", { reply_to: "m1" })).toBe("Send reply");
    expect(externalRequestTitle("calendar_invite", { title: "Review" })).toBe("Send calendar invitations: “Review”");
    const event = { id: "https://dav.example/e1.ics", title: "Dentist", when: "Mon 2026-12-14 09:00–10:00 (Europe/Berlin)" };
    expect(externalRequestTitle("calendar_invite", { ...event, guests: ["a@x.org"] })).toBe("Send calendar invitations to a@x.org: “Dentist”, Mon 2026-12-14 09:00–10:00 (Europe/Berlin)");
    expect(externalRequestTitle("calendar_delete_event", { ...event, guests: ["a@x.org", "b@x.org"] })).toBe("Delete calendar event “Dentist”, Mon 2026-12-14 09:00–10:00 (Europe/Berlin), with 2 guests");
  });

  it("Überschrift und Vorschau zeigen jeden Empfänger, auch hinter einem langen Text", () => {
    const list = Array.from({ length: 40 }, (_, i) => `person${i}@example.org`);
    const mail = (last: string) => ({ text: "x".repeat(9000), subject: "Offer", to: [...list, last].join(", "), cc: "Boss <boss@example.org>", account: "me@example.org" });
    const title = externalRequestTitle("mail_send", mail("a@example.net"));
    expect(title).toMatch(/^Send email to person0@example\.org, .* and \d+ more, cc boss@example\.org: “Offer”$/);
    const [a, b] = [requestPreview(mail("a@example.net")), requestPreview(mail("b@example.net"))];
    expect(a).not.toBe(b);
    for (const who of [...list, "a@example.net", "boss@example.org", "me@example.org"]) expect(a).toContain(who);
    expect(a).toContain("[… 6000 more characters]");
    expect(requestPreview({ message: "y".repeat(5000), channel: "C1", extra: "last" })).toMatch(/^\{\n {2}"channel": "C1"[\s\S]*"extra": "last"/);
    expect(externalRequestTitle("calendar_invite", { id: "e1", guests: ["a@x.org", "b@x.org"] })).toBe("Send calendar invitations to a@x.org, b@x.org");
    expect(externalRequestTitle("mcp__slack__send_message", { channel: "#sales", text: "Hi" })).toBe("Slack: send message to #sales");
    expect(externalRequestTitle("mail_send", { to: "“Boss” <other@example.net>", subject: "Hi" })).toBe("Send email to other@example.net: “Hi”");
  });
});
