// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vom Vertrieb ins Projekt am echten Server (#732): zwei Geräte übergeben denselben Deal oder zwei Deals gleichnamiger
// Projekte ohne Verbindung, und der ganze Weg von einer Anfrage über ein zweites Mitglied bis zum abgeschlossenen
// Projekt im Archiv. Alle Daten sind erfunden. Die Übergabe selbst: packages/brain/test/crm-sales-handoff.test.ts,
// Rechte: scope-isolation.test.ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentStore, domain } from "@based/brain";
import { createCompany, createContact, createPipeline, customersRequest, salesSummary, saveDeal } from "@based/brain/crm";
import {
  addView, archiveDamage, authorID, canonicalStringify, createDatabase, derivedID, ensureWorkspaceTasks, importArchiveRecords, loadArchive, makeBlock, makeRecordID,
  plainText, pv, rowsOf, setValue, sortKeys, updateView, valueCase, WORKSPACE_TASKS_BLOCK_ID, WORKSPACE_TASKS_DATABASE_ID, type RecordKeyString, type WorkspaceStore,
} from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { auth, get, post, protocolHeader, startApp, TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));
vi.setConfig({ testTimeout: 30_000 });

const PASSWORD = "correct horse battery";
const TRACKER = WORKSPACE_TASKS_DATABASE_ID;
const KICKOFF = "2027-03-15";

let cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of [...cleanup].reverse()) await close();
  cleanup = [];
});

async function setup() {
  const app = await startApp({ shareURL: "https://share.example", scheduleEvery: false });
  cleanup.push(() => app.close());
  const store = app.sync.store;
  const device = async (node: string, token = TOKEN) => {
    const ws = openWorkspace(openNodeDatabase(":memory:"), { node, propertyRecords: store.propertyRecords });
    const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token, fetch });
    await sync.syncOnce();
    return { ...ws, sync };
  };
  type Device = Awaited<ReturnType<typeof device>>;
  /** Dreimal ringsum, dann ist Ruhe: Ein weiterer Durchgang schreibt nichts mehr. */
  const settle = async (...all: Device[]) => {
    for (let i = 0; i < 3; i++) for (const d of all) await d.sync.syncOnce();
    const seq = app.sync.persistence.maxSeq();
    for (const d of all) await d.sync.syncOnce();
    expect(app.sync.persistence.maxSeq()).toBe(seq);
  };
  return { app, store, device, settle };
}

const column = (store: WorkspaceStore, name: string) => store.databases.get(TRACKER)!.properties.find((p) => p.name === name)!;
const projectOptions = (store: WorkspaceStore) => (column(store, "Project").options ?? []).map(({ id, name }) => ({ id, name }));
const handoff = (store: WorkspaceStore, rowID: string, name: string) => customersRequest(store, { op: "handoffDeal", rowID, name, kickoffDay: KICKOFF }) as Promise<string>;
const projectOf = (store: WorkspaceStore, id: string) => new AgentStore(store).projects().find((p) => p.id === id);
const linkIDs = (store: WorkspaceStore) => domain.objectLinks(store).map((l) => l.id).sort();
const textsOn = (store: WorkspaceStore, pageID: string) => store.children("b:" + pageID).map((id) => plainText(store.blocks.get(id)!.text));

function saved(result: ReturnType<typeof saveDeal>): string {
  if ("error" in result) throw new Error(result.error);
  return result.rowID;
}

function wonDeal(store: WorkspaceStore, customerID: string) {
  const pipelineID = createPipeline(store, "Sales", "company", ["Lead", "Demo"]).id;
  const rowID = saved(saveDeal(store, { pipelineID, recordID: customerID }, { title: "Website" }));
  saved(saveDeal(store, { rowID }, { outcome: "Won" }));
  return { pipelineID, rowID };
}

function write(store: WorkspaceStore, pageID: string, text: string) {
  const parent = "b:" + pageID, [sk] = sortKeys(store, parent, { kind: "end" }, 1);
  store.transact("Typing", (tx) => tx.put({ kind: "block", data: makeBlock({ id: makeRecordID(), type: "text", parent, sk: sk!, text }, store.now()) }));
}

it.each([
  { title: "der Aufgaben-Tracker ist schon da", tracker: true },
  { title: "beide Geräte legen den Aufgaben-Tracker erst an", tracker: false },
])("zwei Geräte übergeben denselben Deal ohne Verbindung: ein Projekt mit einer Option, $title", async ({ tracker }) => {
  const t = await setup();
  const { rowID } = wonDeal(t.store, createCompany(t.store, { name: "Lunora", domain: "lunora.example" }).id);
  if (tracker) ensureWorkspaceTasks(t.store);
  const a = await t.device("AAAA0001"), b = await t.device("BBBB0002");

  const projectID = await handoff(a.store, rowID, "Website");
  await new Promise((r) => setTimeout(r, 5));
  expect(await handoff(b.store, rowID, "Website relaunch")).toBe(projectID);
  await t.settle(a, b);

  // Die Kennung steht in Workspaces und darf sich nicht ändern, deshalb hier ausgeschrieben.
  const optionID = derivedID("tasks-project-option-v1", TRACKER, projectID);
  for (const store of [t.store, a.store, b.store]) {
    expect(new AgentStore(store).projects().map((p) => ({ id: p.id, name: p.name }))).toEqual([{ id: projectID, name: "Website relaunch" }]);
    expect(projectOptions(store)).toEqual([{ id: optionID, name: "Website relaunch" }]);
    const work = domain.projectTasks(store, projectID)!;
    expect(work).toMatchObject({ linked: [{ databaseID: TRACKER, optionID }], candidates: [], open: 1, done: 0 });
    expect(work.tasks.map((x) => x.title)).toEqual(["Follow up with Website"]);
    expect(rowsOf(store, TRACKER)).toHaveLength(1);
    expect(linkIDs(store)).toEqual(linkIDs(t.store));
  }
  expect(linkIDs(t.store)).toHaveLength(5);
  const taskID = domain.projectTasks(t.store, projectID)!.tasks[0]!.id;
  const keys = [`database:${TRACKER}`, `block:${projectID}`, `block:${taskID}`, ...(t.store.propertyRecords ? [`property:${TRACKER}/${column(t.store, "Project").id}`] : [])] as RecordKeyString[];
  for (const d of [a, b]) for (const key of keys) {
    const here = d.store.record(key);
    expect(here && canonicalStringify(here), key).toBe(canonicalStringify(t.store.record(key)!));
  }

  const seq = t.app.sync.persistence.maxSeq();
  for (const d of [a, b]) expect(await handoff(d.store, rowID, "Once more")).toBe(projectID);
  await t.settle(a, b);
  expect(t.app.sync.persistence.maxSeq()).toBe(seq);
});

it("zwei Geräte übergeben ohne Verbindung verschiedene Deals gleichnamiger Projekte: jedes behält Option und Aufgabe", async () => {
  const t = await setup();
  const dealA = wonDeal(t.store, createCompany(t.store, { name: "Lunora", domain: "lunora.example" }).id).rowID;
  const dealB = wonDeal(t.store, createCompany(t.store, { name: "Solvane", domain: "solvane.example" }).id).rowID;
  ensureWorkspaceTasks(t.store);
  const a = await t.device("AAAA0001"), b = await t.device("BBBB0002");

  const handed = [
    { rowID: dealA, name: "Website", projectID: await handoff(a.store, dealA, "Website") },
    { rowID: dealB, name: "WEBSITE", projectID: await handoff(b.store, dealB, "WEBSITE") },
  ];
  await t.settle(a, b);

  const optionID = (projectID: string) => derivedID("tasks-project-option-v1", TRACKER, projectID);
  for (const store of [t.store, a.store, b.store]) {
    const options = projectOptions(store);
    expect(options).toHaveLength(2);
    expect(options).toEqual(expect.arrayContaining(handed.map(({ projectID, name }) => ({ id: optionID(projectID), name }))));
    for (const { projectID, rowID } of handed) {
      const work = domain.projectTasks(store, projectID)!;
      expect(work).toMatchObject({ linked: [{ databaseID: TRACKER, optionID: optionID(projectID), via: "explicit" }], open: 1, done: 0 });
      expect(work.tasks.map((x) => x.id)).toEqual([derivedID("crm-kickoff-v1", rowID)]);
    }
  }

  // Jedes Gerät wiederholt auch die Übergabe des anderen: nichts Neues.
  const seq = t.app.sync.persistence.maxSeq();
  for (const d of [a, b]) for (const { projectID, rowID, name } of handed) expect(await handoff(d.store, rowID, name)).toBe(projectID);
  await t.settle(a, b);
  expect(t.app.sync.persistence.maxSeq()).toBe(seq);
});

/** Formular „Enquiries“, wie es ein Besitzer teilt. Gibt die Datenbank, ihre Titelspalte und die öffentliche Adresse zurück. */
async function enquiryForm(t: Awaited<ReturnType<typeof setup>>) {
  const { databaseID, blockID } = createDatabase(t.store, { parent: "w", title: "Enquiries" });
  const db = t.store.databases.get(databaseID)!, title = db.properties.find((p) => p.type === "title")!;
  const properties = [title, { id: "mail", name: "Email", type: "email" }, { id: "note", name: "Notes", type: "text" }];
  t.store.transact("Form fields", (tx) => tx.put({ kind: "database", data: { ...db, properties } as never }));
  const viewID = addView(t.store, blockID, "form")!;
  updateView(t.store, viewID, (v) => { v.properties = properties.map((p) => ({ id: p.id, visible: true })) as never; });
  const shared = await post(`${t.app.url}/forms/v1/links/${viewID}`, {});
  expect(shared.status).toBe(201);
  const { link } = shared.body as { link: { url: string } };
  return { databaseID, titleID: title.id, address: t.app.url + new URL(link.url).pathname };
}

async function joinMember(url: string, login: string) {
  await post(url + "/account/v1/setup", { login: "owner@example.org", password: PASSWORD });
  const { code } = (await post(url + "/members/v1/invites", { login, role: "member" })).body!;
  const token = String((await post(url + "/members/v1/join", { code, password: PASSWORD }, {})).body!.token);
  const { members } = (await get(url + "/members/v1")).body as { members: { login: string; shareUser: string }[] };
  return { token, userID: members.find((m) => m.login === login)!.shareUser, headers: { ...protocolHeader(), Authorization: "Bearer " + token } };
}

async function ownerTools(url: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url + "/mcp"), { requestInit: { headers: auth } }));
  cleanup.push(() => client.close());
  return async (name: string, args: Record<string, unknown>) => {
    const reply = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    const text = reply.content.map((c) => c.text).join("\n");
    expect(reply.isError ?? false, text).toBe(false);
    return text;
  };
}

it("von der Anfrage über ein zweites Mitglied bis zum abgeschlossenen Projekt im Archiv", async () => {
  const t = await setup(), { app } = t;

  // Die Anfrage kommt über das öffentliche Formular, einmal wiederholt gesendet.
  const form = await enquiryForm(t);
  const enquiry = { key: "enquiry-0000000000000001", answers: { [form.titleID]: "Ada Example", mail: "ada@lunora.example", note: "New website by spring" } };
  expect((await post(form.address, enquiry, {})).status).toBe(201);
  expect((await post(form.address, enquiry, {})).status).toBe(200);

  // Der Besitzer macht daraus Kunde, Deal und Projekt.
  const owner = await t.device("AAAA0001");
  const [request, ...others] = rowsOf(owner.store, form.databaseID);
  expect(others).toEqual([]);
  const companyID = createCompany(owner.store, { name: "Lunora", domain: "lunora.example" }).id;
  const contactID = createContact(owner.store, { name: plainText(request!.text), email: String(valueCase(request!.values?.mail)?.[1]), companyID }).id;
  const { pipelineID, rowID: dealID } = wonDeal(owner.store, companyID);
  const projectID = await handoff(owner.store, dealID, "Lunora website");
  const pageID = new AgentStore(owner.store).ensureProjectPage(projectID);
  write(owner.store, pageID, "Scope: five pages");
  const taskID = domain.projectTasks(owner.store, projectID)!.tasks[0]!.id;
  await t.settle(owner);

  // Übergabe: Zugang zu Projektseite und Aufgaben, die Folgeaufgabe geht an das Mitglied.
  const mia = await joinMember(app.url, "mia@example.org");
  for (const id of [pageID, WORKSPACE_TASKS_BLOCK_ID]) expect((await post(app.url + "/share/v1/grants", { userID: mia.userID, pageID: id, role: "edit" })).status).toBe(200);
  setValue(owner.store, taskID, column(owner.store, "Assignee").id, pv("person", ["mia"]));
  await t.settle(owner);

  // Das Mitglied hat Seite und Aufgabe, aber nichts aus dem Vertrieb und nicht den Projekt-Record.
  const member = await t.device("BBBB0002", mia.token);
  member.store.userID = authorID({ kind: "guest", name: "mia" });
  expect(textsOn(member.store, pageID)).toContain("Scope: five pages");
  expect(valueCase(member.store.blocks.get(taskID)?.values?.[column(member.store, "Assignee").id])).toEqual(["person", ["mia"]]);
  const hidden = { projectID, dealID, companyID, contactID, requestID: request!.id };
  for (const [name, id] of Object.entries(hidden)) expect(member.store.blocks.has(id), name).toBe(false);
  expect(linkIDs(member.store)).toEqual([]);

  // Es arbeitet weiter: Notiz auf der Seite, Aufgabe erledigt.
  write(member.store, pageID, "Kickoff done, next call on Friday");
  const status = column(member.store, "Status");
  setValue(member.store, taskID, status.id, pv("status", status.options!.find((o) => o.name === "Completed")!.id));
  await t.settle(member, owner);

  // Was es nicht sieht, ändert es auch mit gefälschten Records nicht, und der Export bleibt dem Besitzer.
  const before = Object.values(hidden).map((id) => canonicalStringify(t.store.record(`block:${id}` as RecordKeyString)!));
  const forged = Object.values(hidden).map((id) => {
    const record = structuredClone(t.store.record(`block:${id}` as RecordKeyString)!) as { data: { text?: unknown; stamp: { millis: number } } };
    return { ...record, data: { ...record.data, text: "Taken over", stamp: { ...record.data.stamp, millis: record.data.stamp.millis + 100_000 } } };
  });
  const pushed = await post(app.url + "/sync/v2/push", { deletions: [], records: forged }, mia.headers);
  expect(pushed.status).toBe(200);
  expect(pushed.body!.rejected).toEqual(expect.arrayContaining(Object.values(hidden).map((id) => ({ kind: "block", id }))));
  expect(Object.values(hidden).map((id) => canonicalStringify(t.store.record(`block:${id}` as RecordKeyString)!))).toEqual(before);
  const refused = await post(app.url + "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_workspace", arguments: { format: "archive" } } }, { ...mia.headers, Accept: "application/json, text/event-stream" });
  expect(refused.status).toBe(403);

  // Beim Besitzer kommt alles an. Eine erneute Übergabe legt nichts an.
  expect(domain.projectTasks(owner.store, projectID)).toMatchObject({ open: 0, done: 1, tasks: [{ id: taskID, status: "Completed", assignees: ["mia"] }] });
  expect(owner.store.blocks.get(taskID)!.updatedBy).toBe(member.store.userID);
  const seq = app.sync.persistence.maxSeq();
  expect(await handoff(owner.store, dealID, "Once more")).toBe(projectID);
  await t.settle(owner, member);
  expect(app.sync.persistence.maxSeq()).toBe(seq);

  // Abschließen („done“, einen eigenen Zustand „archiviert“ gibt es nicht) und ausgeben.
  new AgentStore(owner.store).updateProject(projectID, { status: "done" });
  await t.settle(owner, member);
  const tool = await ownerTools(app.url);
  const page = await tool("export_page", { id: pageID });
  for (const text of ["Scope: five pages", "Kickoff done, next call on Friday"]) expect(page).toContain(text);
  const exported = await tool("export_workspace", { format: "archive" });
  const hash = /\.based\.zip”.*based-asset:([0-9a-f]{64})/.exec(exported)?.[1];
  expect(hash, exported).toBeDefined();
  const file = await fetch(`${app.url}/sync/v2/asset/${hash}`, { headers: { ...protocolHeader(), ...auth } });
  expect(file.status).toBe(200);

  // Ein leerer Workspace hat danach den ganzen Vorgang samt Verbindungen.
  const { read } = loadArchive(new Uint8Array(await file.arrayBuffer()));
  expect(archiveDamage(read)).toBeUndefined();
  const { store: restored } = openWorkspace(openNodeDatabase(":memory:"), { node: "REST0003", propertyRecords: t.store.propertyRecords });
  expect(importArchiveRecords(restored, read)).toMatchObject({ keptNewer: 0, skipped: 0 });
  expect(rowsOf(restored, form.databaseID).map((r) => [r.id, plainText(r.text)])).toEqual([[request!.id, "Ada Example"]]);
  expect([companyID, contactID].map((id) => plainText(restored.blocks.get(id)?.text))).toEqual(["Lunora", "Ada Example"]);
  expect(salesSummary(restored, Date.now(), { pipelineID, state: "won", limit: 50 }).detail!.rows).toMatchObject([{ rowID: dealID, recordID: companyID, projectID }]);
  expect(projectOf(restored, projectID)).toMatchObject({ name: "Lunora website", data: { status: "done", pageID } });
  expect(domain.projectTasks(restored, projectID)).toMatchObject({ open: 0, done: 1, tasks: [{ id: taskID, assignees: ["mia"] }] });
  expect(textsOn(restored, pageID)).toEqual(textsOn(t.store, pageID));
  expect(linkIDs(t.store)).toHaveLength(5);
  expect(linkIDs(restored)).toEqual(linkIDs(t.store));
});
