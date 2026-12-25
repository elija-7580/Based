// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, expect, it, vi } from "vitest";
import { AgentStore, answerToolRequest, COMPANY_POLICY_ID, COMPANY_POLICY_TYPE, companyPolicies, companyPolicyRecord, putRecord, type CompanyPolicyData } from "@based/brain";
import { createPage, keyOf, MemoryPersistence, WorkspaceStore, type WireRecord } from "@based/core";
import type { SqlDatabase, SqlValue } from "@based/sync";
import { AgentPolicy, POLICY_KEY } from "../src/agent-policy.js";
import { get, post, startApp, TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const OWNER = "owner@example.org", PASSWORD = "correct horse battery";
const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); expect(companyPolicies()).toEqual([]); });

async function server(opts: Parameters<typeof startApp>[0] = {}, account = true) {
  const app = await startApp(opts);
  closers.push(() => app.close());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  if (account) expect((await post(`${app.url}/account/v1/setup`, { login: OWNER, password: PASSWORD })).status).toBe(201);
  const set = (policy: unknown, token = TOKEN, current: string | undefined = PASSWORD) => post(`${app.url}/agents/v1/policy`, { policy, current }, bearer(token));
  const join = async (login: string, role: "admin" | "member") => {
    const invited = await post(`${app.url}/members/v1/invites`, { login, role });
    return (await post(`${app.url}/members/v1/join`, { code: invited.body!.code, password: "another long passphrase", name: role }, {})).body!.token as string;
  };
  const mcp = async (path = "/mcp") => {
    const client = new Client({ name: "example-app", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(app.url + path), { requestInit: { headers: bearer(TOKEN) } }));
    closers.push(() => client.close());
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
      return { text: r.content.map((c) => c.text).join("\n"), isError: r.isError === true };
    };
    return { client, call };
  };
  return { app, bearer, set, join, mcp };
}

/** Der Record, wie ein Gerät ihn schicken würde. */
function forged(policy: CompanyPolicyData): WireRecord {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "test" });
  store.transact("x", (tx) => putRecord(store, tx, COMPANY_POLICY_TYPE, COMPANY_POLICY_ID, "x", policy));
  return store.record(POLICY_KEY)!;
}

it("only the owner changes the rules, with the password", async () => {
  const { app, bearer, set, join } = await server();
  const url = `${app.url}/agents/v1/policy`;
  expect((await get(url)).body).toMatchObject({ policy: { v: 1 }, active: false, canChange: true, hasAccount: true });
  expect((await set({ groups: { mail: "deny" } }, TOKEN, "wrong password")).status).toBe(401);
  // Ohne Passwort reicht auch das Haupt-Token nicht: ein Agent auf dem Server könnte es kennen.
  expect((await post(url, { policy: {} })).status).toBe(400);
  expect((await set({ rules: "allow based.*" })).status).toBe(400);
  const signedIn = (await post(`${app.url}/account/v1/login`, { login: OWNER, password: PASSWORD, name: "Laptop" }, {})).body!.token as string;
  expect((await set({ groups: { mail: "deny" } }, signedIn)).body).toMatchObject({ policy: { groups: { mail: "deny" } }, active: true });

  const admin = await join("admin@example.org", "admin");
  expect((await get(url, bearer(admin))).body).toMatchObject({ policy: { groups: { mail: "deny" } }, canChange: false });
  expect((await set({}, admin, "another long passphrase")).status).toBe(403);
  const member = await join("member@example.org", "member");
  expect((await get(url, bearer(member))).status).toBe(403);
  expect((await set({}, member)).status).toBe(403);
  const aiApp = (await post(`${app.url}/devices/mcp`, { name: "Example" })).body!.token as string;
  expect((await set({}, aiApp)).status).toBe(403);
  const phone = (await post(`${app.url}/devices`, { name: "Phone" })).body!.token as string;
  expect((await set({}, phone)).status).toBe(403);
  expect(app.sync.agentPolicy.current()).toMatchObject({ groups: { mail: "deny" } });
  // Im Protokoll steht nur die eine gelungene Änderung, ohne den Text der Regeln.
  const log = (await get(`${app.url}/audit/v1?category=agents`)).body!.entries as { action: string; actor: { kind: string }; detail: unknown }[];
  expect(log).toEqual([expect.objectContaining({ action: "agent_rules_changed", actor: expect.objectContaining({ kind: "owner", label: OWNER }), detail: { everyChange: false, blocked: 1, asked: 0, toolRules: 0 } })]);
});

it("a server without an account can't set rules, because nothing would protect them", async () => {
  const { set } = await server({}, false);
  expect((await set({ askBeforeChanges: true })).status).toBe(409);
});

it("devices, tools and restored copies can't change or remove the rules", async () => {
  const { app, set } = await server();
  const store = app.sync.store;
  await set({ askBeforeChanges: true });
  const rule = { askBeforeChanges: true };
  expect(companyPolicyRecord(store)).toMatchObject(rule);
  const weak = forged({ v: 1, updatedAt: Date.now() + 60_000 });
  const pushed = await post(`${app.url}/sync/v2/push`, { records: [weak], deletions: [] });
  expect(pushed.status).toBe(200);
  // Das Gerät bekommt die Fassung des Servers zurück und übernimmt sie.
  expect(pushed.body!.restamped).toEqual([{ kind: "block", id: COMPANY_POLICY_ID }]);
  expect(JSON.stringify(pushed.body!.newer)).toContain("askBeforeChanges");
  await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: COMPANY_POLICY_ID }] });
  expect(companyPolicyRecord(store)).toMatchObject(rule);
  store.transact("x", (tx) => tx.remove(keyOf("block", COMPANY_POLICY_ID)));
  expect(app.sync.agentPolicy.current()).toMatchObject(rule);
  await vi.waitFor(() => expect(companyPolicyRecord(store)).toMatchObject(rule));
});

it("survives a restart, and lifting the rules stays lifted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "policy-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, "w.sqlite");
  const first = await server({ db });
  await first.set({ groups: { delete: "deny" } });
  const old = first.app.sync.store.record(POLICY_KEY)!;
  await closers.pop()!();
  const second = await server({ db }, false);
  expect(second.app.sync.agentPolicy.current()).toMatchObject({ groups: { delete: "deny" } });
  expect((await second.set({})).body).toMatchObject({ active: false });
  // Ein Gerät, das noch die alte Fassung hat, bringt sie nicht zurück.
  await post(`${second.app.url}/sync/v2/push`, { records: [old], deletions: [] });
  expect(companyPolicies()).toEqual([]);
});

it("a new server takes over the rules a device still has; peers exchange the newer version", async () => {
  const { app } = await server();
  await post(`${app.url}/sync/v2/push`, { records: [forged({ v: 1, askBeforeChanges: true, updatedAt: 1000 })], deletions: [] });
  expect(app.sync.agentPolicy.current()).toMatchObject({ askBeforeChanges: true, updatedAt: 1000 });
  const from = (p: CompanyPolicyData) => app.sync.pushDecoded({ records: [forged(p)], deletions: [], stamps: new Map() }, true);
  from({ v: 1, updatedAt: 500 });
  expect(app.sync.agentPolicy.current()).toMatchObject({ askBeforeChanges: true });
  from({ v: 1, groups: { web: "deny" }, updatedAt: 2000 });
  expect(app.sync.agentPolicy.current()).toEqual({ v: 1, groups: { web: "deny" }, updatedAt: 2000 });
  expect(companyPolicyRecord(app.sync.store)).toEqual({ v: 1, groups: { web: "deny" }, updatedAt: 2000 });
});

it("only the owner's device brings rules to a new server", async () => {
  const { app, bearer, join } = await server();
  const phone = (await post(`${app.url}/devices`, { name: "Phone" })).body!.token as string;
  const admin = await join("admin@example.org", "admin");
  const push = (token: string) => post(`${app.url}/sync/v2/push`, { records: [forged({ v: 1, askBeforeChanges: true, updatedAt: 1000 })], deletions: [] }, bearer(token));
  for (const token of [phone, admin]) {
    expect((await push(token)).status).toBe(200);
    expect(app.sync.agentPolicy.current()).toBeUndefined();
  }
  await push(TOKEN);
  expect(app.sync.agentPolicy.current()).toMatchObject({ askBeforeChanges: true });
});

it("rules that can't be read stop the server instead of being forgotten", () => {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "test" });
  const db = (rows: () => Record<string, SqlValue>[]) => ({ exec: () => {}, run: () => {}, all: (sql: string) => (sql.includes("sqlite_master") ? [{ 1: 1 }] : rows()) }) as unknown as SqlDatabase;
  expect(() => new AgentPolicy(db(() => { throw new Error("disk I/O error"); }), store)).toThrow("disk I/O error");
  expect(() => new AgentPolicy(db(() => [{ policy: "{broken", updated: 1 }]), store)).toThrow(/can't be read/);
});

it("AI apps over MCP: blocked tools fail, changes wait for a person, reading stays", async () => {
  const { app, set, mcp } = await server();
  const store = app.sync.store;
  const agents = new AgentStore(store);
  // Jemand hat für sich alles freigegeben.
  agents.saveMain((d) => { d.permissions = { mode: "free", rules: "allow based.*" }; });
  const page = createPage(store, { title: "Example" });
  const { call, client } = await mcp();
  expect((await call("create_page", { title: "Before" })).text).toContain("id:");
  await set({ askBeforeChanges: true, groups: { delete: "deny" }, rules: "deny based.read_page(path:Private/Example/**)" });

  const asked = await call("create_page", { title: "After" });
  expect(asked.text).toContain("Asked the user");
  const pages = () => [...store.blocks.values()].filter((b) => b.type === "page" && JSON.stringify(b.text ?? "").includes("After"));
  expect(pages()).toHaveLength(0);
  const id = /request ([^ )]+)/.exec(asked.text)![1]!;
  answerToolRequest(store, id, true);
  await vi.waitFor(() => expect(agents.run(id)?.data.status).toBe("done"));
  expect(pages()).toHaveLength(1);

  for (const [name, args] of [["trash_page", { id: page }], ["run_tool", { name: "trash_page", args: { id: page } }], ["read_page", { id: page }]] as const) {
    const r = await call(name, args);
    expect(r.isError, name).toBe(true);
    expect(r.text).toContain("Not allowed on this server");
  }
  await expect(client.readResource({ uri: `based://page/${page}` })).rejects.toThrow(/Not allowed on this server/);
  expect((await call("list_pages")).isError).toBe(false);

  // Gesperrt, nachdem gefragt wurde: die Zustimmung führt nichts mehr aus.
  const late = /request ([^ )]+)/.exec((await call("create_page", { title: "Late" })).text)![1]!;
  await set({ rules: "deny based.create_page" });
  answerToolRequest(store, late, true);
  await vi.waitFor(() => expect(agents.run(late)?.data.status).toBe("failed"));
  await set({});
  expect((await call("create_page", { title: "Free again" })).text).toContain("id:");
});
