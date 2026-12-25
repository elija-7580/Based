// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentStore, answerToolRequest, putRecord, RUN_TYPE, updateRecord } from "@based/brain";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { auditCSV, AuditLog, csvCell, type AuditEntry } from "../src/audit.js";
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
    await vi.waitFor(() => expect(["done", "failed"]).toContain(new AgentStore(app.sync.store).run(run)?.data.status));
    expect(app.share.state.links.filter((l) => l.revokedAt === undefined)).toEqual([]);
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
