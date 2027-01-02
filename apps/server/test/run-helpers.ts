// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server mit einem Postfach, einem Modell nach Skript und Konten: für Tests, was ein Lauf von wem benutzen darf.
import { AgentStore, fixed, MAIN_AGENT_ID } from "@based/brain";
import { addRow, ensureWorkspaceTasks, MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, expect } from "vitest";
import { ServerAgents } from "../src/agent-engine.js";
import { RunAccess } from "../src/run-access.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { OWNER } from "../src/share.js";
import { auth, get, post, startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

export const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

export const SUBJECT = "Private offer 4711";
const sse = (events: { type: string }[]) => new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
  { status: 200, headers: { "content-type": "text/event-stream" } });
const begin = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } };
const end = (stop: string) => [{ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 1 } }, { type: "message_stop" }];
export const callTool = (id: string, name: string, input: object) => sse([begin,
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name, input: {} } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  { type: "content_block_stop", index: 0 }, ...end("tool_use")] as { type: string }[]);
export const say = (text: string) => sse([begin,
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  { type: "content_block_stop", index: 0 }, ...end("end_turn")] as { type: string }[]);

export async function setup(script: (() => Response | Promise<Response>)[], scheduleEvery: number | false = false) {
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  await box.deliver({ from: "anna@example.com", subject: SUBJECT, text: "Here is the offer." });
  const bodies: string[] = [];
  const fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(String(init?.body ?? ""));
    return (script[bodies.length - 1] ?? (() => say("Done.")))();
  }) as unknown as NonNullable<ConstructorParameters<typeof ServerAgents>[1]["fetch"]>;
  const app = await startApp({ scheduleEvery, mail: { transport, pollMs: 20, retryMs: 10 },
    agentEngine: (store, ctx) => new ServerAgents(store, { env: { BASED_ANTHROPIC_API_KEY: "sk-test" }, fetch, ...ctx }).engine() });
  apps.push(app);
  await app.mail.addAccount(accountInput());
  await until(async () => (await app.mail.accounts())[0]?.state === "connected", "first sync");
  const server = new AgentStore(app.sync.store);
  server.saveMain(d => { d.permissions = { mode: "free", rules: "" }; });
  const finish = async (id: string) => {
    await app.scheduler.cycle();
    await until(() => ["done", "failed", "needsYou", "cancelled"].includes(server.run(id)!.data.status), "run to settle");
    return server.run(id)!.data;
  };
  return { app, box, bodies, server, finish };
}

export async function join(url: string, role: "admin" | "member", name: string = role) {
  const password = "correct horse battery";
  await post(url + "/account/v1/setup", { login: "owner@example.org", password });
  const login = `${name}@example.org`;
  const invite = await post(url + "/members/v1/invites", { login, role });
  const joined = await post(url + "/members/v1/join", { code: invite.body!.code, password }, {});
  const member = ((await get(url + "/members/v1")).body!.members as { id: string; login: string; shareUser?: string }[]).find(m => m.login === login)!;
  return { headers: { Authorization: "Bearer " + String(joined.body!.token) }, account: member.id, shareUser: member.shareUser };
}

export const joinAdmin = async (url: string) => (await join(url, "admin")).headers;

export const clientStore = (propertyRecords?: boolean) => new AgentStore(new WorkspaceStore({ node: "client", persistence: new MemoryPersistence(), ...(propertyRecords === undefined ? {} : { propertyRecords }) }));
export const RUN = { kind: "subagent", status: "queued", title: "Mail", agentID: MAIN_AGENT_ID, instructions: fixed`Look at the mail.` } as const;

export type Headers = Record<string, string>;
export type App = Awaited<ReturnType<typeof startApp>>;
export const HOUR = 3_600_000;

/** Ein Gerät mit dem Stand des Servers für `ids`; `send` überträgt alles, was seitdem auf ihm anders ist. */
export function device(app: App, ids: readonly string[]) {
  const agents = clientStore(app.sync.store.propertyRecords), store = agents.store;
  const pull = () => store.applyRemote(ids.map(id => app.sync.store.record(id as `block:${string}`)!));
  pull();
  const changed = new Set<string>();
  store.observe(c => { if (c.origin !== "remote") for (const key of c.keys) changed.add(key); });
  const send = async (headers: Headers = auth) => {
    const records = [...changed].map(key => store.record(key as `block:${string}`)!);
    changed.clear();
    const pushed = await post(app.url + "/sync/v2/push", { records, deletions: [] }, headers);
    expect(pushed.status).toBe(200);
  };
  return { agents, store, send };
}

export function tasks(app: App) {
  const store = app.sync.store, { databaseID, blockID } = ensureWorkspaceTasks(store)!;
  const properties = store.databases.get(databaseID)!.properties;
  const person = properties.find(p => p.type === "person")!.id, status = properties.find(p => p.type === "status")!;
  const option = (name: string) => status.options!.find(o => o.name === name)!.id;
  const create = () => addRow(store, databaseID, { title: "Read the mail", template: "" })!;
  // In the newer file format every property is a record of its own.
  const schema = [`database:${databaseID}`, ...properties.map(p => `property:${databaseID}/${p.id}`)];
  const on = (row: string) => device(app, [...schema.filter(id => store.record(id as `block:${string}`)), `block:${blockID}`, `block:${row}`]);
  return { databaseID, blockID, person, status: status.id, option, create, on };
}

export type Other = "guest" | "link" | "member" | "admin";
export const OTHERS: readonly Other[] = ["guest", "link", "member", "admin"];

/** Ein anderes Konto, das den Tracker bearbeiten darf. */
export async function sharer(app: App, kind: Other, pageID: string): Promise<Headers> {
  if (kind === "link") {
    return { Authorization: "Bearer " + app.share.createLink("access", pageID, "edit", OWNER).secret! };
  }
  if (kind === "member") {
    const member = await join(app.url, "member");
    app.share.setGrant(member.shareUser!, pageID, "edit", OWNER);
    return member.headers;
  }
  if (kind === "admin") return joinAdmin(app.url);
  const guest = app.share.createUser("Ari");
  app.share.setGrant(guest.id, pageID, "edit", OWNER);
  return { Authorization: "Bearer " + app.share.issueUserToken(guest.id)! };
}

export const access = (app: App) => new RunAccess(app.sync.persistence.db);
export const assigned = async (server: AgentStore, row: string, prefix: string) => {
  const find = () => server.runs().find(r => r.data.taskRowID === row && r.data.assignee?.startsWith(prefix));
  await until(() => !!find(), "run for the task");
  return find()!.id;
};
