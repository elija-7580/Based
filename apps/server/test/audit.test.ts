// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { executeTool, type ToolPolicy, AgentStore, answerToolRequest, createToolRequest, putRecord, RUN_TYPE, updateRecord } from "@based/brain";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { newRecoveryCode } from "../src/account.js";
import { auditCSV, AUDITED_ROUTES, AuditLog, csvCell, type AuditEntry } from "../src/audit.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { startApp, TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const OWNER = "owner@example.org";
const PASSWORD = "correct horse battery";
const MEMBER_PASSWORD = "another long passphrase";
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

async function server(opts: Parameters<typeof startApp>[0] = {}) {
  const app = await startApp({ scheduleEvery: false, ...opts });
  let open = true;
  const close = async () => { if (open) { open = false; await app.close(); } };
  cleanup.push(close);
  const call = async (method: string, url: string, token: string, data?: unknown) => {
    const r = await fetch(app.url + url, { method, headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(data === undefined ? {} : { "Content-Type": "application/json" }) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const text = await r.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten vieler Routen, im Test frei gelesen
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: r.status, json, text, headers: r.headers };
  };
  const setup = async () => {
    const recoveryCodes = (await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD })).json.recoveryCodes as string[];
    return { recoveryCodes, token: (await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD, name: "MacBook" })).json.token as string };
  };
  const join = async (login: string, role: "admin" | "member") => {
    const { code } = (await call("POST", "/members/v1/invites", TOKEN, { login, role })).json;
    const token = (await call("POST", "/members/v1/join", "", { code, password: MEMBER_PASSWORD, name: login.split("@")[0], device: "Laptop" })).json.token as string;
    const id = (await call("GET", "/members/v1", TOKEN)).json.members.find((m: { login: string }) => m.login === login).id as string;
    return { code: code as string, token, id };
  };
  const entries = async (query = "", by = TOKEN) => (await call("GET", `/audit/v1${query}`, by)).json.entries as AuditEntry[];
  return { app, call, setup, join, entries, close };
}
const actions = (list: AuditEntry[]) => list.map((e) => e.action);

describe("activity log", () => {
  it("records sign-in, invitations, roles, devices and sharing, with who did it", async () => {
    const { app, call, setup, join, entries } = await server();
    const owner = await setup();
    const mara = await join("mara@example.org", "admin");
    const page = app.pages.create({ title: "Salary review 2027", markdown: "Confidential" });
    const link = (await call("POST", "/share/v1/links", mara.token, { kind: "invite", pageID: page, role: "edit" })).json;
    const guest = (await call("POST", "/share/v1/invites/accept", "", { secret: link.secret, name: "Ada" })).json;
    await call("POST", "/share/v1/grants", owner.token, { pageID: page, userID: guest.user?.id ?? app.share.state.users.at(-1)!.id, role: "view" });
    const device = (await call("POST", "/devices", mara.token, { name: "iPad" })).json;
    await call("POST", `/members/v1/accounts/${mara.id}/role`, owner.token, { role: "member" });
    await call("DELETE", `/members/v1/accounts/${mara.id}`, owner.token);
    await call("POST", "/account/v1/logout", owner.token);

    const list = (await entries()).reverse();
    expect(actions(list)).toEqual([
      "account_created", "sign_in", "member_invited", "member_joined", "sign_in", "share_link_created", "share_invite_accepted", "share_access_set",
      "device_added", "member_role_changed", "member_removed", "sign_out",
    ]);
    const of = (action: string) => list.find((e) => e.action === action)!;
    expect(of("account_created").actor).toEqual({ kind: "token", label: "Server token" });
    expect(of("sign_in")).toMatchObject({ actor: { kind: "owner", label: OWNER }, target: { kind: "device", label: "MacBook" } });
    expect(of("member_joined")).toMatchObject({ actor: { kind: "admin", id: mara.id, label: "mara@example.org" }, detail: { role: "admin" } });
    expect(of("share_link_created")).toMatchObject({ actor: { kind: "admin", label: "mara@example.org" }, target: { kind: "page", id: page }, detail: { kind: "invite", role: "edit", link: link.id } });
    expect(of("share_invite_accepted").actor).toMatchObject({ kind: "guest", label: "Ada" });
    expect(of("share_access_set")).toMatchObject({ actor: { kind: "owner", label: OWNER }, detail: { person: "Ada", role: "view" } });
    expect(of("device_added")).toMatchObject({ actor: { kind: "admin" }, target: { kind: "device", label: "iPad" } });
    expect(of("member_role_changed")).toMatchObject({ actor: { kind: "owner" }, target: { label: "mara@example.org" }, detail: { from: "admin", to: "member", linksEnded: 1 } });
    // Beim Abmelden ist das Gerät schon weg, der Name steht trotzdem da.
    expect(of("sign_out")).toMatchObject({ actor: { kind: "owner", label: OWNER }, target: { label: "MacBook" } });

    // Weder Titel noch Inhalt, weder Token noch Code, weder Link noch Passwort: nirgends im Protokoll oder im Export.
    const everything = JSON.stringify(list) + (await call("GET", "/audit/v1/export?format=csv", TOKEN)).text + (await call("GET", "/audit/v1/export?format=json", TOKEN)).text;
    for (const secret of ["Salary", "Confidential", TOKEN, PASSWORD, MEMBER_PASSWORD, owner.token, mara.token, mara.code, link.secret, device.token, guest.token, ...owner.recoveryCodes]) {
      expect(secret).toBeTruthy();
      expect(everything).not.toContain(secret);
    }
    expect(everything).not.toMatch(/bd[a-z]_/);
  });

  it("only the owner and admins read or export it", async () => {
    const { app, call, setup, join } = await server();
    const owner = await setup(), admin = await join("mara@example.org", "admin"), member = await join("lena@example.org", "member");
    const paired = (await call("POST", "/devices", owner.token, { name: "Old phone" })).json.token as string;
    const mcp = (await call("POST", "/devices/mcp", owner.token, { name: "Claude" })).json.token as string;
    const page = app.pages.create({ title: "Plan", markdown: "x" });
    const link = (await call("POST", "/share/v1/links", owner.token, { kind: "access", pageID: page, role: "view" })).json.secret as string;
    expect(mcp).toMatch(/^bdm_/);
    for (const url of ["/audit/v1", "/audit/v1/export?format=csv", "/audit/v1/export?format=json"]) {
      for (const by of [TOKEN, owner.token, admin.token]) expect((await call("GET", url, by)).status, url).toBe(200);
      for (const by of [paired, member.token, mcp, link]) expect((await call("GET", url, by)).status, url).toBe(403);
      expect((await call("GET", url, "")).status).toBe(401);
    }
    // Ein Export steht selbst im Protokoll; eine abgelehnte Anfrage bekommt nichts.
    expect((await call("GET", "/audit/v1?category=log", TOKEN)).json.entries).toHaveLength(6);
    // Es gibt keinen Weg, einen Eintrag zu ändern oder zu löschen.
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) for (const url of ["/audit/v1", "/audit/v1/1"]) expect((await call(method, url, TOKEN, {})).status).toBeGreaterThanOrEqual(404);
  });

  it("pages through entries and filters by category", async () => {
    const { call, setup, join, entries } = await server();
    await setup();
    await join("lena@example.org", "member");
    expect(actions(await entries("?category=members"))).toEqual(["member_joined", "member_invited"]);
    const first = (await call("GET", "/audit/v1?limit=3", TOKEN)).json;
    expect(first).toMatchObject({ more: true });
    const rest = (await call("GET", `/audit/v1?limit=3&before=${first.entries.at(-1).seq}`, TOKEN)).json;
    expect(rest.more).toBe(false);
    expect([...first.entries, ...rest.entries].map((e: AuditEntry) => e.seq)).toEqual([5, 4, 3, 2, 1]);
    for (const q of ["?category=constructor", "?limit=x", "?before=-1"]) expect((await call("GET", "/audit/v1" + q, TOKEN)).status, q).toBe(400);
    expect((await call("GET", "/audit/v1/export?format=xlsx", TOKEN)).status).toBe(400);
  });

  it("summarizes confirmed events only for authorized log readers", async () => {
    let now = 1_800_000_000_000;
    const { call, setup, join } = await server({ nowMillis: () => now });
    await setup();
    const member = await join("reader@example.org", "member");
    for (let n = 0; n < 2; n++) {
      await call("POST", "/account/v1/login", "", { login: OWNER, password: "incorrect example" });
      now += 61_000;
    }
    await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD });
    const read = (token: string) => call("GET", "/audit/v1/notices", token);
    expect([401, 403]).toContain((await read(member.token)).status);
    const first = await read(TOKEN);
    expect(first.json).toMatchObject({ status: "ok", notices: [{ count: 2, rule: "success_after_failures" }] });
    expect(JSON.stringify(first.json)).not.toContain(OWNER);
    expect((await read(TOKEN)).json).toEqual(first.json);
  });

  it("notes failed sign-ins without what was typed for an unknown address, at most once a minute", async () => {
    let now = Date.now();
    const { call, setup, entries } = await server({ nowMillis: () => now });
    await setup();
    const fail = (login: string) => call("POST", "/account/v1/login", "", { login, password: "wrong password here" });
    for (let i = 0; i < 3; i++) await fail(OWNER);
    await fail("my-secret-password@example.org");
    const failed = async () => (await entries()).filter((e) => e.action === "sign_in_failed");
    expect(await failed()).toMatchObject([{ actor: { kind: "unknown" } }, { target: { label: OWNER } }]);
    expect(JSON.stringify(await entries())).not.toContain("my-secret-password");
    now += 61_000;
    await fail(OWNER);
    expect(await failed()).toHaveLength(3);
  });

  it("records who allowed or declined what an agent asked for, without its content", async () => {
    const { app, call, join, entries } = await server();
    const mara = await join("mara@example.org", "admin");
    const page = app.pages.create({ title: "Board minutes", markdown: "Private" });
    const mcp = (await call("POST", "/devices/mcp", mara.token, { name: "Claude" })).json.token as string;
    const headers = { Authorization: `Bearer ${mcp}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const ask = async (name: string, args: object) => {
      const text = await (await fetch(app.url + "/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name, args } } }) })).text();
      return /request ([0-9a-f-]{36})/i.exec(text)![1]!;
    };
    const share = await ask("share_page", { id: page, kind: "link" }), trash = await ask("trash_page", { id: page });
    // Die Antwort kommt wie aus der App: als geänderter Lauf über den Sync, mit dem Token des Antwortenden.
    const answer = async (id: string, ok: boolean, by: string) => {
      const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "DEVA" });
      const client = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: by });
      await client.syncOnce();
      answerToolRequest(ws.store, id, ok);
      await client.syncOnce();
      expect(client.lastError).toBeFalsy();
    };
    await answer(share, true, TOKEN);
    await vi.waitFor(() => expect(app.share.state.links).toHaveLength(1));
    await answer(trash, false, mara.token);

    const list = await entries();
    const of = (action: string) => list.find((e) => e.action === action);
    expect(of("agent_request_allowed")).toMatchObject({ actor: { kind: "token" }, target: { kind: "run", id: share }, detail: { tool: "share_page" } });
    expect(of("agent_request_denied")).toMatchObject({ actor: { kind: "admin", label: "mara@example.org" }, target: { id: trash }, detail: { tool: "trash_page" } });
    expect(of("share_link_created")).toMatchObject({ actor: { kind: "token" }, target: { id: page }, detail: { agent: true } });
    expect(JSON.stringify(list)).not.toMatch(/Board minutes|Private/);

    // Die App des Admins hat gefragt: der Link endet mit seinem Konto.
    expect(new AgentStore(app.sync.store).run(share)?.data.status).toBe("done");
    await call("DELETE", `/members/v1/accounts/${mara.id}`, TOKEN);
    expect(app.share.state.links[0]!.revokedAt).toBeDefined();
  });

  it("an approval of an admin who is removed right after leaves no working link", async () => {
    const { app, call, join } = await server();
    const mara = await join("mara@example.org", "admin");
    const page = app.pages.create({ title: "Plan", markdown: "x" });
    const mcp = (await call("POST", "/devices/mcp", TOKEN, { name: "Claude" })).json.token as string;
    const r = await fetch(app.url + "/mcp", { method: "POST", headers: { Authorization: `Bearer ${mcp}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name: "share_page", args: { id: page, kind: "link" } } } }) });
    const run = /request ([0-9a-f-]{36})/i.exec(await r.text())![1]!;
    const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "DEVB" });
    const client = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: mara.token });
    await client.syncOnce();
    answerToolRequest(ws.store, run, true);
    await client.syncOnce();
    // Der Server führt Zugestimmtes kurz danach aus; egal ob vor oder nach dem Entfernen, es bleibt kein offener Link.
    expect((await call("DELETE", `/members/v1/accounts/${mara.id}`, TOKEN)).status).toBe(200);
    await vi.waitFor(() => expect(["done", "failed", "cancelled"]).toContain(new AgentStore(app.sync.store).run(run)?.data.status));
    expect(app.share.state.links.filter((l) => l.revokedAt === undefined)).toEqual([]);
  });

  // The service is signed in as the owner; only its owner decides about actions with it (docs/architecture/workspace-scope.md).
  it.each(["owner", "admin", "removed admin"])("a connected service is asked only when its owner allows it (%s)", async (who) => {
    const { app, call, join } = await server();
    const mara = await join("mara@example.org", "admin");
    const name = "mcp__demo__send", store = app.sync.store;
    const sent = vi.fn(async () => ({ text: "Sent", isError: false }));
    let connected!: () => void;
    const connecting = new Promise<void>((r) => { connected = r; });
    // Die Verbindung zum Dienst wird erst nach der Zustimmung aufgebaut und braucht eine Weile.
    const host = vi.spyOn(app.connections, "host").mockImplementation(async () => {
      await connecting;
      return { specs: [{ name, description: "", inputSchema: {} }], call: sent } as unknown as Awaited<ReturnType<typeof app.connections.host>>;
    });
    let run = "";
    createToolRequest(store, { name, input: { to: "x" }, actor: { kind: "agent", name: "Claude" }, title: "Send", onCreated: (id) => {
      run = id;
      new EffectLedger(app.sync.persistence.db).record(id, undefined, name, { input: { to: "x" }, connection: null });
    } });
    const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "DEVC" });
    const client = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: who === "owner" ? TOKEN : mara.token });
    await client.syncOnce();
    answerToolRequest(ws.store, run, true);
    await client.syncOnce();
    if (who === "owner") await vi.waitFor(() => expect(host).toHaveBeenCalled());
    if (who === "removed admin") expect((await call("DELETE", `/members/v1/accounts/${mara.id}`, TOKEN)).status).toBe(200);
    connected();
    await vi.waitFor(() => expect(new AgentStore(store).run(run)?.data.status).toMatch(who === "owner" ? /^done$/ : who === "admin" ? /^failed$/ : /^(cancelled|failed)$/));
    expect(sent).toHaveBeenCalledTimes(who === "owner" ? 1 : 0);
    if (who === "admin") expect(new AgentStore(store).run(run)?.data.result).toContain("Only the account that owns this connection");
  });

  it("takes neither free text from a member's fake run nor the address of a published page", async () => {
    const { app, call, join } = await server();
    const lena = await join("lena@example.org", "member");
    const wiki = app.pages.create({ title: "Wiki", markdown: "x" });
    const store = app.sync.store;
    const put = (id: string, parent: string, name: string, x: object) => store.transact("run", (tx) => {
      if (!store.blocks.has(id)) putRecord(store, tx, RUN_TYPE, id, "Run", { v: 1, kind: "sub", status: "needsYou", agentID: "a", title: "Run", startedAt: 0, usage: {}, approval: { callID: "c", name, arguments: {} } });
      updateRecord<Record<string, unknown>>(tx, RUN_TYPE, id, (d) => { Object.assign(d, x); });
      tx.update(id, (b) => { b.parent = parent; });
    });
    for (const [id, parent, name] of [["fake", `b:${wiki}`, "Salary of Ada"], ["real", "w", "Salary of Ada"]] as const) {
      put(id, parent, name, {});
      put(id, parent, name, { status: "queued", approval: undefined, resume: { ok: true, name, callID: "c", arguments: {} } });
    }
    const published = (await call("POST", "/share/v1/links", TOKEN, { kind: "publish", pageID: wiki, role: "view" })).json.id as string;
    await call("POST", `/share/v1/links/${published}/revoke`, TOKEN);
    void lena;
    const entries = (await call("GET", "/audit/v1", TOKEN)).json.entries as AuditEntry[];
    expect(entries.filter((e) => e.action === "agent_request_allowed")).toMatchObject([{ target: { id: "real" }, detail: { tool: "other" } }]);
    expect(entries.map((e) => e.action)).toContain("share_link_revoked");
    expect(JSON.stringify(entries)).not.toContain("Salary");
    expect(JSON.stringify(entries)).not.toContain(published);
  });

  it("exports CSV that cannot run formulas, and JSON", async () => {
    const { call, setup, entries } = await server();
    await setup();
    const evil = `=HYPERLINK("http://example.org","x")`;
    await call("POST", "/devices", TOKEN, { name: evil });
    const csv = await call("GET", "/audit/v1/export?format=csv", TOKEN);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="based-activity-\d{4}-\d\d-\d\d\.csv"$/);
    expect(csv.headers.get("cache-control")).toBe("no-store");
    expect(csv.text).toContain(`"'=HYPERLINK(""http://example.org"",""x"")"`);
    expect(csv.text).not.toMatch(/(^|,)"?[=+@-]/m);
    const json = await call("GET", "/audit/v1/export?format=json", TOKEN);
    expect(json.headers.get("content-disposition")).toContain(".json");
    expect(json.json.entries.map((e: { action: string }) => e.action)).toEqual(["account_created", "sign_in", "device_added", "log_exported", "log_exported"]);
    expect(json.json.entries[2].target.label).toBe(evil);
    expect(await entries("?category=log")).toHaveLength(2);
  });

  it("records connections, scheduling links, mail exports and restores once they succeeded", async () => {
    const { call, setup, entries } = await server();
    const { token } = await setup();
    expect((await call("PUT", "/connections/v1/mcp/c1", token, { auth: "token", url: "https://mcp.example.org/mcp", token: "private-value" })).status).toBe(200);
    expect((await call("PUT", "/connections/v1/mcp/c2", token, { auth: "token", url: "http://no", token: "private-value" })).status).toBe(400);
    expect((await call("PUT", "/connections/v1/models/openai", token, { key: "sk-private-value", models: [] })).status).toBe(200);
    expect((await call("DELETE", "/connections/v1/mcp/c1", token)).status).toBe(200);
    const list = (await entries("?category=devices")).filter((e) => e.action.startsWith("connection_"));
    expect(list.map((e) => [e.action, e.actor.label, e.target?.id, e.detail?.kind])).toEqual([["connection_removed", OWNER, "c1", "service"], ["connection_added", OWNER, "openai", "model"], ["connection_added", OWNER, "c1", "service"]]);
    expect(JSON.stringify(await entries())).not.toMatch(/private-value|mcp\.example/);
  });

  it("a change and its entry are saved together or not at all; a missing entry elsewhere is named later", async () => {
    const { app, call, setup, join, entries } = await server();
    const { token } = await setup();
    const mara = await join("mara@example.org", "member"), page = app.pages.create({ title: "Plan", markdown: "x" }), db = app.sync.persistence.db;
    const link = (await call("POST", "/share/v1/links", token, { kind: "access", pageID: page, role: "view" })).json, invite = (await call("POST", "/share/v1/links", token, { kind: "invite", pageID: page, role: "edit" })).json;
    const device = (await call("POST", "/devices", token, { name: "iPad" })).json;
    const before = await entries(), state = JSON.stringify(app.share.state);
    db.exec("CREATE TRIGGER full BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'full'); END");
    const tried: [string, string, unknown?][] = [
      ["POST", "/share/v1/links", { kind: "access", pageID: page, role: "view" }], ["POST", `/share/v1/links/${link.id}/role`, { role: "edit" }], ["POST", `/share/v1/links/${link.id}/revoke`],
      ["POST", "/share/v1/invites/accept", { secret: invite.secret, name: "Ada" }], ["POST", "/share/v1/grants", { pageID: page, userID: app.share.state.users[0]!.id, role: "view" }],
      ["POST", "/devices", { name: "Phone" }], ["DELETE", `/devices/${device.device.id}`], ["POST", "/devices/mcp", { name: "Claude" }],
      ["POST", "/members/v1/invites", { login: "new@example.org", role: "member" }], ["POST", `/members/v1/accounts/${mara.id}/role`, { role: "admin" }], ["DELETE", `/members/v1/accounts/${mara.id}`],
      ["POST", "/account/v1/password", { current: PASSWORD, password: "a new long password" }],
    ];
    for (const [method, url, body] of tried) expect((await call(method, url, token, body)).status, url).toBe(500);
    expect(JSON.stringify(app.share.state)).toBe(state);
    expect((await call("GET", "/devices", token)).json.devices).toHaveLength(2);
    expect((await call("GET", "/members/v1", token)).json).toMatchObject({ invites: [], members: [{ role: "member" }] });
    expect((await call("GET", "/members/v1/me", mara.token)).status).toBe(200);
    // Anmelden geht trotzdem. Was in einer anderen Datei liegt, gilt schon: beides steht danach als Lücke da.
    expect((await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD })).status).toBe(201);
    expect((await call("PUT", "/connections/v1/models/openai", token, { key: "sk-private-value", models: [] })).status).toBe(200);
    db.exec("DROP TRIGGER full");
    expect(await entries()).toEqual(before);
    expect((await call("DELETE", `/devices/${device.device.id}`, token)).status).toBe(200);
    expect((await call("POST", "/share/v1/grants", token, { pageID: page, userID: app.share.state.users[0]!.id, role: "view" })).status).toBe(200);
    const added = (await entries()).slice(0, -before.length);
    expect(actions(added)).toEqual(["share_access_set", "log_entries_missed", "device_revoked"]);
    expect(added[1]).toMatchObject({ actor: { kind: "server" }, detail: { count: 2 } });
  });

  it("changes that changed nothing leave no entry", async () => {
    const { app, call, setup, entries } = await server({ shareURL: "https://share.example.org" });
    const { token } = await setup();
    const page = app.pages.create({ title: "Plan", markdown: "x" }), link = (await call("POST", "/share/v1/links", token, { kind: "access", pageID: page, role: "view" })).json;
    await call("POST", `/share/v1/links/${link.id}/revoke`, token);
    const before = await entries();
    expect((await call("POST", `/share/v1/links/${link.id}/revoke`, token)).status).toBe(200);
    expect((await call("DELETE", "/calendar/v1/booking-links/none", token)).status).toBe(200);
    expect(await entries()).toEqual(before);
  });

  it("records scheduling links and exports that agents make", async () => {
    const { app, call, setup, entries } = await server({ shareURL: "https://share.example.org" });
    const { token } = await setup();
    const page = app.pages.create({ title: "Salary plan", markdown: "Private" }), day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const tool = (name: string, input: object) => call("POST", "/calendar/v1/booking-links/tool", token, { name, input });
    const made = JSON.parse((await tool("booking_link_create", { title: "Intro", from: day(3), to: day(9), zone: "Europe/Vienna" })).json.text) as { id: string; url: string };
    await tool("booking_link_delete", { id: made.id });
    const start = Date.parse(day(4) + "T10:00:00Z");
    const own = (await call("POST", "/calendar/v1/booking-links", token, { title: "Own", zone: "Europe/Vienna", slots: [{ startMs: start, endMs: start + 1_800_000 }] })).json;
    const mcp = (await call("POST", "/devices/mcp", token, { name: "Claude" })).json.token as string;
    const headers = { Authorization: `Bearer ${mcp}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    for (const [name, args] of [["export_page", { id: page }], ["export_workspace", { format: "archive" }], ["export_page", { id: "missing" }]] as const) {
      await (await fetch(app.url + "/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name, args } } }) })).text();
    }
    const list = (await entries()).reverse();
    expect(list.filter((e) => e.action.startsWith("booking_")).map((e) => [e.action, e.actor.label, e.target?.id, e.detail?.agent])).toEqual([
      ["booking_link_created", OWNER, made.id, true], ["booking_link_removed", OWNER, made.id, true], ["booking_link_created", OWNER, own.id, undefined]]);
    expect(list.filter((e) => e.action === "content_exported").map((e) => [e.actor.label, e.target?.id, e.detail])).toEqual([["Claude", page, { format: "markdown", agent: true }], ["Claude", undefined, { format: "archive", agent: true }]]);
    expect(JSON.stringify(list)).not.toContain("Salary");
    expect(JSON.stringify(list)).not.toContain(made.url.split("#")[1]);
  });

  it("a failed sign-in that could not be recorded does not silence the next one", () => {
    let now = 1_000_000;
    const db = openNodeDatabase(":memory:"), log = new AuditLog(db, () => now);
    db.exec("CREATE TRIGGER full BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'full'); END");
    log.failedSignIn(OWNER);
    db.exec("DROP TRIGGER full");
    log.failedSignIn(OWNER);
    log.failedSignIn(OWNER);
    now -= 500_000; // Uhr zurückgestellt
    log.failedSignIn(OWNER);
    expect(actions(log.all())).toEqual(["sign_in_failed", "log_entries_missed", "sign_in_failed"]);
  });

  it("every route in the list of recorded routes exists", async () => {
    const dir = mkdtempSync(path(tmpdir(), "based-audit-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const { app } = await server({ db: path(dir, "w.sqlite"), backupDir: path(dir, "backups") });
    const known = new Set(app.router.routes.map((r) => `${r.method} ${r.path}`));
    expect(Object.keys(AUDITED_ROUTES).filter((r) => !known.has(r))).toEqual([]);
  });

  it("sends a long log in pieces and stops when the access ends in between", async () => {
    const { app, call, setup } = await server();
    const { token } = await setup();
    const log = new AuditLog(app.sync.persistence.db);
    app.sync.persistence.db.exec("BEGIN");
    for (let i = 0; i < 5_000; i++) log.add("sign_out", { target: { kind: "device", id: `d${i}`, label: "Müller; =1+1 " + "x".repeat(100) } });
    app.sync.persistence.db.exec("COMMIT");
    const csv = await call("GET", "/audit/v1/export?format=csv", token);
    expect(csv.text.trimEnd().split("\r\n")).toHaveLength(5_000 + 2 + 1 + 1);
    expect((await call("GET", "/audit/v1/export?format=json", token)).json.entries).toHaveLength(5_004);
    const pages = vi.spyOn(AuditLog.prototype, "pages").mockImplementationOnce(async function* () { yield log.all().slice(0, 10); await call("POST", "/account/v1/logout", token); yield log.all().slice(10, 20); });
    await expect(call("GET", "/audit/v1/export?format=csv", token)).rejects.toThrow();
    pages.mockRestore();
    const [stopped, , started] = log.list().entries;
    expect([started!.action, stopped!.action]).toEqual(["log_exported", "log_export_stopped"]);
    expect(stopped).toMatchObject({ actor: { label: OWNER }, detail: { format: "csv", reason: "access_ended", export: started!.seq } });
  });

  it("every cell is quoted, and every way to start a formula is defused", () => {
    for (const s of ["=1", "+1", "-1", "@x", "\t=1", " =1", "＝1", "＋1", "－1", "＠x", "\r=1", "\n=1"]) expect(csvCell(s), JSON.stringify(s)).toBe(`"'${s}"`);
    // Ein Name mit Trennzeichen: beim Öffnen mit anderem Trenner beginnt dahinter eine neue Zelle.
    expect(csvCell("Ada;=1+41;x")).toBe(`"Ada;'=1+41;x"`);
    expect(csvCell("Ada, @x")).toBe(`"Ada, '@x"`);
    expect(csvCell("Mara")).toBe('"Mara"');
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell(-5)).toBe('"-5"');
    expect(csvCell(undefined)).toBe('""');
    const entry: AuditEntry = { seq: 1, at: 0, action: "sign_in", actor: { kind: "owner", label: "=cmd" }, detail: { a: "x", b: 2 } };
    const lines = auditCSV([entry]).split("\r\n");
    expect(lines[0]!.startsWith("\uFEFF\"number\"")).toBe(true);
    expect(lines[1]).toBe(`"1","1970-01-01T00:00:00.000Z","sign_in","owner","'=cmd","","","","","a=x; b=2"`);
  });

  it("the table only grows: changing and deleting rows fails, tokens in names are hidden", () => {
    const db = openNodeDatabase(":memory:");
    const log = new AuditLog(db, () => 5);
    log.add("device_added", { target: { kind: "device", id: "d", label: "Phone bdo_abcdefghijklmnop\nx" } });
    expect(log.all()[0]!.target!.label).toBe("Phone [hidden] x");
    // Auch ein Wiederherstellungs-Code, den jemand in ein Namensfeld tippt; Kennungen und gewöhnliche Namen bleiben.
    const other = new AuditLog(openNodeDatabase(":memory:"), () => 5), id = "a2b3c4d5-2b3c-4d5e-8f9a-b2c3d4e5f6a7", code = newRecoveryCode();
    for (const label of [code, `Mac ${code.toUpperCase()}`, code.replace(/-/g, " "), "k3fd9xwqm2ha", id, "Lenas MacBook", "Kitchenphone"]) other.add("device_added", { target: { kind: "device", id, label } });
    expect(other.all().map((e) => e.target!.label)).toEqual(["[hidden]", "Mac [hidden]", "[hidden]", "[hidden]", id, "Lenas MacBook", "Kitchenphone"]);
    expect(other.all().every((e) => e.target!.id === id)).toBe(true);
    expect(() => db.run("UPDATE audit_log SET actor_label = 'x'", [])).toThrow(/append-only/);
    expect(() => db.run("DELETE FROM audit_log", [])).toThrow(/append-only/);
    expect(log.all()).toHaveLength(1);
  });

  it("a server with one account keeps its data and tokens; the log starts empty and only fills", async () => {
    const dir = mkdtempSync(path(tmpdir(), "based-audit-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const db = path(dir, "based.sqlite");
    const first = await server({ db });
    const { token } = await first.setup();
    const page = first.app.pages.create({ title: "Notes", markdown: "Hello" });
    const link = (await first.call("POST", "/share/v1/links", token, { kind: "access", pageID: page, role: "view" })).json.secret as string;
    await first.close();
    // Stand von vorher: ohne die neuen Tabellen.
    const raw = openNodeDatabase(db);
    for (const t of ["audit_log", "member_accounts", "member_codes", "member_devices"]) raw.exec(`DROP TABLE ${t}`);
    raw.close();
    const again = await server({ db });
    expect(await again.entries()).toEqual([]);
    expect((await again.call("GET", "/devices", token)).status).toBe(200);
    expect((await again.call("GET", "/share/v1/me", link)).status).toBe(200);
    expect(again.app.sync.store.blocks.has(page)).toBe(true);
    expect((await again.call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD })).status).toBe(201);
    expect(actions(await again.entries())).toEqual(["sign_in"]);
  });
});

it("retains confirmed security notices across a restart and removes admin access on demotion", async () => {
  const dir = mkdtempSync(path(tmpdir(), "based-security-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = path(dir, "test.sqlite");
  let now = 1_800_000_000_000;
  const opts = { db, nowMillis: () => now };
  const first = await server(opts);
  await first.setup();
  const admin = await first.join("admin@example.invalid", "admin");
  const audit = new AuditLog(first.app.sync.persistence.db, opts.nowMillis);
  const notices = "/audit/v1/notices";
  audit.add("access_locked");
  now += 1_000;
  audit.add("access_locked");
  const snapshot = await first.call("GET", notices, admin.token);
  expect(snapshot.json).toMatchObject({ status: "ok", notices: [{ count: 2, rule: "access_locked" }] });
  await first.close();
  const second = await server(opts);
  expect((await second.call("GET", notices, TOKEN)).json).toEqual(snapshot.json);
  expect((await second.call("POST", "/members/v1/accounts/" + admin.id + "/role", TOKEN, { role: "member" })).status).toBe(200);
  expect([401, 403]).toContain((await second.call("GET", notices, admin.token)).status);
  now += 86_400_000;
  expect((await second.call("GET", notices, TOKEN)).json.notices).toEqual([]);
});

it("reports only confirmed rule blocks, omits input and call IDs, and leaves denial intact when logging fails", async () => {
  const { app, call, entries } = await server();
  const audit = new AuditLog(app.sync.persistence.db);
  let policy!: ToolPolicy;
  audit.guardAgentEngine(req => { policy = req.policy; return undefined; })({
    runID: "test-run", policy: { mode: "free", rules: () => "deny" },
  });
  const invoke = vi.fn(async () => ({ text: "unreachable", isError: false }));
  const host = { specs: [{ name: "create_page", description: "", inputSchema: {} }], isWrite: () => true, call: invoke };
  const run = (id: string) => executeTool(host, { id, name: "create_page", arguments: { title: "never recorded" } },
    policy, new AbortController().signal, () => {});
  for (const id of ["private-one", "private-one", "private-two"]) expect((await run(id)).isError).toBe(true);
  expect(JSON.stringify(await entries())).not.toMatch(/never recorded|private-/);
  const result = await call("GET", "/audit/v1/notices", TOKEN);
  expect(result.json).toMatchObject({ notices: [{ rule: "repeated_policy_block", count: 2, tool: "create_page" }] });
  vi.spyOn(audit, "add").mockImplementation(() => { throw new Error("offline"); });
  expect((await run("private-three")).isError).toBe(true);
  expect(invoke).not.toHaveBeenCalled();
});
