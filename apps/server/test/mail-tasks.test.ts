// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createPage, databaseOfRow, valueCase } from "@based/core";
import { createContact } from "@based/brain/crm";
import { AgentStore, createToolRequest, domain, delegateTask, MAIN_AGENT_ID } from "@based/brain";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { get, post, startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

it("binds a task and its run to the correct mail account without disclosing the subject, even across restart", async () => {
  const transport = new FakeMailTransport();
  const db = join(mkdtempSync(join(tmpdir(), "based-thread-")), "workspace.sqlite");
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.org", subject: "Private subject", text: "Confidential details." });
  const start = () => startApp({ db, scheduleEvery: false, mail: { transport } });
  let app = await start();
  try {
    await app.mail.addAccount(accountInput());
    await until(async () => (await app.mail.accounts())[0]?.state === "connected");
    const thread = (await app.mail.threads()).threads[0]!;
    const args = { accountID: thread.accountId, threadID: thread.id, to: { agentID: MAIN_AGENT_ID }, text: "Check proposal" };
    const url = app.url + "/mail/v1/delegate";
    expect((await post(url, args, {})).status).toBe(401);
    const device = await post(app.url + "/devices/mcp", { name: "Outside" });
    const client = { Authorization: "Bearer " + device.body!.token };
    expect((await post(url, args, client)).status).toBe(403);
    expect((await post(url, { ...args, accountID: "other" })).status).toBe(404);
    expect((await post(url, { ...args, to: { agentID: "gone" } })).status).toBe(409);
    expect(new AgentStore(app.sync.store).runs()).toHaveLength(0);
    const result = await post(url, args);
    expect(result.status).toBe(200);
    const { sourceID, rowID, runID } = result.body!;
    expect(sourceID).toMatch(/^mail:/);
    expect(domain.objectLinks(app.sync.store)).toHaveLength(2);
    expect(JSON.stringify([...app.sync.store.blocks.values()])).not.toMatch(/Private subject|Confidential details|anna@example/);
    await app.close();
    app = await start();
    const lookup = app.url + "/mail/v1/task-links?";
    const from = new URLSearchParams({ accountID: thread.accountId, threadID: thread.id }).toString();
    expect((await get(lookup + from, {})).status).toBe(401);
    expect((await get(lookup + from, client)).status).toBe(403);
    for (const q of [from, "rowID=" + rowID, "runID=" + runID, "sourceID=" + sourceID]) {
      expect((await get(lookup + q)).body).toEqual({ links: [{ accountID: thread.accountId, threadID: thread.id, sourceID, rowID, runID }] });
    }
    expect((await get(lookup + "threadID=" + thread.id)).status).toBe(400);
    expect((await get(lookup + from.replace(thread.accountId, "other"))).status).toBe(404);
    const another = "different@example.org";
    await transport.mailbox(another).deliver({ from: "b@example.org", subject: "Second account" });
    await app.mail.addAccount(accountInput(another));
    await until(async () => (await app.mail.threads()).threads.length === 2);
    const second = (await app.mail.threads()).threads.find(t => t.accountId !== thread.accountId)!;
    app.mail.store.db.run("UPDATE mail_messages SET thread_id=? WHERE account_id=?", [thread.id, second.accountId]);
    const secondLink = await post(app.url + "/mail/v1/delegate", { ...args, accountID: second.accountId });
    expect(secondLink.status).toBe(200);
    expect(secondLink.body!.sourceID).not.toBe(sourceID);
    expect((await get(lookup + from)).body).toEqual({ links: [{ accountID: thread.accountId, threadID: thread.id, sourceID, rowID, runID }] });
    expect(box.sent).toHaveLength(0);
  } finally { await app.close(); }
});

it("resolves both task and run back to the original page or person after restarting the server", async () => {
  const db = join(mkdtempSync(join(tmpdir(), "based-delegate-")), "workspace.sqlite");
  const start = () => startApp({ db, scheduleEvery: false });
  let app = await start();
  try {
    const store = app.sync.store;
    const agents = new AgentStore(store);
    let interrupted = "";
    createToolRequest(store, { name: "mail_send", title: "Review", input: {}, actor: { kind: "agent", name: "App" },
      onCreated: id => { interrupted = id; } });
    agents.updateRun(interrupted, { status: "running", approval: null,
      resume: { name: "mail_send", callID: "request", arguments: {}, server: interrupted, ok: true } });
    const sources = [
      { type: "page", id: createPage(store, { title: "Context" }) },
      { type: "person", id: createContact(store, { name: "Contact" }).id },
    ] as const;
    const assigned = sources.map(source => {
      const result = delegateTask(store, agents, { source, text: "Check", to: { agentID: MAIN_AGENT_ID } });
      if (result.status !== "assigned") throw new Error("Expected assignment.");
      return { source, rowID: result.rowID, runID: result.run.id };
    });
    await app.close();
    app = await start();
    expect(new AgentStore(app.sync.store).run(interrupted)?.data.status).toBe("failed");
    const ix = new domain.RelationIndex(app.sync.store);
    for (const { source, rowID, runID } of assigned) {
      for (const ref of [{ type: "task", id: rowID }, { type: "run", id: runID }] as const) {
        expect(ix.outgoing(ref).map(e => e.to)).toContainEqual(source);
        expect(ix.outgoing(source).map(e => e.to)).toContainEqual(ref);
      }
    }
  } finally { await app.close(); }
});

it("links a conversation to a person or page by hand and makes a plain task from it, without copying mail content", async () => {
  const transport = new FakeMailTransport();
  const db = join(mkdtempSync(join(tmpdir(), "based-maillink-")), "workspace.sqlite");
  await transport.mailbox(ME).deliver({ from: "anna@example.org", subject: "Private subject", text: "Confidential details." });
  const start = () => startApp({ db, scheduleEvery: false, mail: { transport } });
  let app = await start();
  try {
    await app.mail.addAccount(accountInput());
    await until(async () => (await app.mail.accounts())[0]?.state === "connected");
    const thread = (await app.mail.threads()).threads[0]!;
    const store = app.sync.store;
    const page = { id: createPage(store, { title: "Offer" }) };
    const at = { accountID: thread.accountId, threadID: thread.id };
    const link = app.url + "/mail/v1/link";
    expect((await post(link, { ...at, targetID: page.id }, {})).status).toBe(401);
    expect((await post(link, { ...at, accountID: "other", targetID: page.id })).status).toBe(404);
    expect((await post(link, { ...at, targetID: "gone" })).status).toBe(404);
    const first = await post(link, { ...at, targetID: page.id });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ existed: false, type: "page" });
    const sourceID = String(first.body!.sourceID);
    expect(sourceID).toMatch(/^mail:/);
    expect((await post(link, { ...at, targetID: page.id })).body).toMatchObject({ existed: true, sourceID });
    expect(domain.objectLinks(store).map(l => [l.data.a, l.data.b])).toEqual([[{ type: "mail", id: sourceID }, { type: "page", id: page.id }]]);
    expect((await get(app.url + "/mail/v1/task-links?sourceID=" + encodeURIComponent(sourceID))).body).toEqual({ links: [{ ...at, sourceID, targetID: page.id }] });

    expect((await post(app.url + "/mail/v1/task", { ...at, title: " " })).status).toBe(400);
    const input = { ...at, title: "Answer Anna", due: "2026-12-24", priority: "High" };
    expect((await post(app.url + "/mail/v1/task", { ...input, due: "2026-02-30" })).status).toBe(400);
    expect((await post(app.url + "/mail/v1/task", { ...input, priority: "Bad" })).status).toBe(400);
    const taskURL = app.url + "/mail/v1/task?op=mail_task_retry_12345";
    const task = await post(taskURL, input);
    expect((await post(taskURL, input)).body).toEqual(task.body);
    expect(task.status).toBe(200);
    expect(task.body!.sourceID).toBe(sourceID);
    const rowID = String(task.body!.rowID);
    const props = databaseOfRow(store, rowID)!.properties;
    const priority = props.find(p => p.name === "Priority")!;
    const cells = store.blocks.get(rowID)!.values!;
    expect(valueCase(cells[priority.id])?.[1]).toBe(priority.options!.find(o => o.name === "High")!.id);
    expect(valueCase(cells[props.find(p => p.name === "Due")!.id])?.[1]).toMatchObject({ day: "2026-12-24", includeTime: false });
    expect(domain.objectRefOf(store, rowID)).toEqual({ type: "task", id: rowID });
    expect(domain.objectLinks(store)).toHaveLength(2);
    expect(new AgentStore(store).runs()).toHaveLength(0);
    expect(JSON.stringify([...store.blocks.values()])).not.toMatch(/Private subject|Confidential details|anna@example/);

    await app.close();
    app = await start();
    expect(app.sync.store.blocks.get(rowID)?.values).toEqual(cells);
    const lookup = app.url + "/mail/v1/task-links?sourceID=" + encodeURIComponent(sourceID);
    const linked = (await get(lookup)).body!.links;
    expect(linked).toHaveLength(2);
    expect(linked).toContainEqual({ ...at, sourceID, targetID: rowID });
    expect(linked).toContainEqual({ ...at, sourceID, targetID: page.id });
    // Gelöste Verbindung: die Kennung führt nicht mehr zur Unterhaltung.
    domain.unlinkObjects(app.sync.store, sourceID, page.id);
    expect((await get(lookup)).body!.links).toEqual([{ ...at, sourceID, targetID: rowID }]);
    domain.unlinkObjects(app.sync.store, sourceID, rowID);
    expect((await get(app.url + "/mail/v1/task-links?sourceID=" + encodeURIComponent(sourceID))).body).toEqual({ links: [] });
  } finally { await app.close(); }
});
