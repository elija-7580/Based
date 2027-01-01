// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { MailVault, type AccountRow } from "../src/mail/store.js";
import { GmailOAuth, gmailSettings, readGrant, sealGrant } from "../src/mail/gmail.js";
import type { MailCredentials, MailSession } from "../src/mail/transport.js";
import { auth, get, post, startApp } from "./helpers.js";
import { accountInput, makeService, ME, until } from "./mail-helpers.js";

const client = { clientID: "mock.apps.googleusercontent.com", clientSecret: "client-secret-fixture" };
const redirect = "http://127.0.0.1:4999/oauth/callback";
const fullMail = "https://mail.google.com/";
const contactsScope = "https://www.googleapis.com/auth/contacts";
function provider(scope = fullMail) {
  const requests: URLSearchParams[] = [];
  let refreshes = 0;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url) === "https://openidconnect.googleapis.com/v1/userinfo") {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer initial-access");
      return Response.json({ email: ME, email_verified: true });
    }
    expect(String(url)).toBe("https://oauth2.googleapis.com/token");
    expect(init?.redirect).toBe("error");
    const params = init?.body as URLSearchParams;
    requests.push(params);
    if (params.get("grant_type") === "refresh_token") {
      refreshes++;
      return Response.json({ access_token: "renewed-" + refreshes, refresh_token: "rotated-" + refreshes, expires_in: 3600 });
    }
    return Response.json({ access_token: "initial-access", refresh_token: "offline-secret", expires_in: 3600, scope });
  };
  return { fetch, requests };
}

class GoogleTransport extends FakeMailTransport {
  seen: string[] = [];
  private async check(creds: MailCredentials) {
    if (!creds.accessToken) throw new Error("Missing OAuth");
    expect(creds.password).toBe("");
    expect(creds).toMatchObject({ user: ME, ...gmailSettings() });
    this.seen.push(await creds.accessToken());
  }
  override async connect(creds: MailCredentials) {
    await this.check(creds);
    return super.connect(creds);
  }
  override async verifySmtp(creds: MailCredentials) {
    await this.check(creds);
    return super.verifySmtp(creds);
  }
}

describe("Gmail OAuth", () => {
  it("keeps legacy password data intact and binds grants to the account, address and credential type", () => {
    const vault = new MailVault();
    const a: AccountRow = { id: "a1", name: ME, user: ME, email: ME, paused: false, firstSyncDone: false, state: "connecting", ...gmailSettings() };
    const password = vault.seal(a.id, "old-password");
    const grant = { client_id: client.clientID, client_secret: client.clientSecret, refresh_token: "secret" };
    const blob = sealGrant(vault, a, grant);
    expect(vault.open(a.id, password)).toBe("old-password");
    expect(readGrant(vault, a, password)).toBeUndefined();
    expect(vault.open(a.id, blob)).toBeUndefined();
    expect(vault.open(a.id, blob.slice(1))).toBeUndefined();
    expect(readGrant(vault, a, blob)).toEqual(grant);
    expect(readGrant(vault, { ...a, id: "a2" }, blob)).toBeUndefined();
    expect(readGrant(vault, { ...a, email: "new@example.org", user: "new@example.org" }, blob)).toBeUndefined();
    expect(readGrant(vault, { ...a, imap: { ...a.imap, host: "example.org" } }, blob)).toBeUndefined();
  });

  it("exchanges a one-use PKCE code, verifies both protocols and refreshes the sealed grant after restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-gmail-"));
    const transport = new GoogleTransport();
    transport.mailbox(ME, "");
    const google = provider();
    const mail = { file: join(dir, "mail.sqlite"), transport, googleFetch: google.fetch };
    let app = await startApp({ mail });
    try {
      const base = app.url + "/mail/v1/gmail/";
      const start = await post(base + "start", { ...client, email: ME, redirect: app.url + "/oauth/callback" });
      expect(start.status).toBe(200);
      const state = String(start.body?.state);
      const url = new URL(String(start.body?.url));
      expect(url.origin).toBe("https://accounts.google.com");
      expect(url.searchParams.get("scope")?.split(" ")).toContain(fullMail);
      expect(url.searchParams.get("scope")?.split(" ")).not.toContain(contactsScope);
      expect(url.searchParams.get("state")).toBe(state);
      expect(url.searchParams.get("access_type")).toBe("offline");
      expect(JSON.stringify(start.body)).not.toContain(client.clientSecret);
      await fetch(app.url + "/oauth/callback?state=" + state + "&code=mock-code");
      const result = await get(app.url + "/local/oauth/result?state=" + state);
      const finish = { state, code: result.body?.code };
      const linked = await post(base + "finish", finish);
      expect(linked.status).toBe(200);
      expect(linked.body?.account).toMatchObject({ auth: "google", email: ME, ...gmailSettings() });
      expect(JSON.stringify(linked.body)).not.toMatch(/offline-secret|client-secret-fixture|initial-access/);
      const account = (await app.mail.accounts())[0]!;
      expect((await post(base + "config", {})).body).toMatchObject({ configured: true });
      const second = await post(base + "start", { redirect: app.url + "/oauth/callback" });
      expect(new URL(String(second.body?.url)).searchParams.get("client_id")).toBe(client.clientID);
      expect(JSON.stringify(second.body)).not.toContain(client.clientSecret);
      const saved = app.mail.store.sealedPassword(account.id)!;
      expect(saved[0]).toBe(2);
      expect(Buffer.from(saved).toString()).not.toMatch(/offline-secret|client-secret-fixture|initial-access/);
      const exchange = google.requests[0]!;
      expect(exchange.get("client_secret")).toBe(client.clientSecret);
      expect(exchange.get("code")).toBe("mock-code");
      expect(createHash("sha256").update(exchange.get("code_verifier")!).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
      expect((await post(base + "finish", finish)).status).toBe(400);
      expect((await post(base + "config", { accountID: account.id })).body).toEqual({ configured: true, contactsAvailable: true, includeContacts: false, calendarAvailable: true, includeCalendar: false, workspaceServices: [] });
      await until(async () => (await app.mail.accounts())[0]?.state === "connected");
      expect(transport.seen).toEqual(["initial-access", "initial-access", "initial-access"]);
      await expect(app.mail.updateAccount(account.id, { smtp: { ...account.smtp, host: "elsewhere.example.org" } })).rejects.toMatchObject({ status: 409 });
      await expect(app.mail.updateAccount(account.id, { password: "override" })).rejects.toMatchObject({ status: 409 });
      await app.mail.updateAccount(account.id, { senderName: "Test Sender" });
      for (let attempt = 1; attempt <= 2; attempt++) {
        await app.close();
        app = await startApp({ mail });
        await until(async () => (await app.mail.accounts())[0]?.state === "connected");
        expect(google.requests.at(-1)?.get("refresh_token")).toBe(attempt === 1 ? "offline-secret" : "rotated-1");
        expect(transport.seen.at(-1)).toBe("renewed-" + attempt);
        expect((await app.mail.accounts())[0]?.senderName).toBe("Test Sender");
      }
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("shares an opt-in server grant with People and keeps two-way sync off until separately approved", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-gmail-contacts-"));
    const transport = new GoogleTransport();
    transport.mailbox(ME, "");
    const google = provider(fullMail + " " + contactsScope);
    const calls: string[] = [];
    const googleFetch: typeof fetch = async (url, init) => {
      if (!String(url).startsWith("https://people.googleapis.com/v1/people/me/connections?")) return google.fetch(url, init);
      expect(init?.redirect).toBe("error");
      calls.push(new Headers(init?.headers).get("authorization")!);
      return Response.json({ totalItems: 0 });
    };
    const options = { db: join(dir, "workspace.sqlite"), mail: { transport, googleFetch } };
    let app = await startApp(options);
    const sync = () => app.url + "/contacts/v1/sync";
    const accounts = async () => (await get(sync())).body?.accounts as { id: string; enabled: boolean }[];
    const signIn = async (fields: object) => {
      const base = app.url + "/mail/v1/gmail/";
      const start = await post(base + "start", { redirect: app.url + "/oauth/callback", ...fields });
      expect(start.status).toBe(200);
      return { scopes: new URL(String(start.body?.url)).searchParams.get("scope")!.split(" "),
        finish: await post(base + "finish", { state: start.body?.state, code: "code" }) };
    };
    try {
      const joint = await signIn({ ...client, includeContacts: true });
      expect(joint.scopes).toEqual(["openid", "email", fullMail, contactsScope]);
      expect(joint.finish.status).toBe(200);
      const accountID = (await app.mail.accounts())[0]!.id;
      expect((await post(app.url + "/mail/v1/gmail/config", { accountID })).body).toMatchObject({ includeContacts: true });
      const listed = await accounts();
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({ provider: "google", gmailAccountID: accountID, user: ME, enabled: false });
      expect(JSON.stringify([joint.finish.body, listed])).not.toMatch(/client-secret|offline-secret|initial-access/);
      expect(calls).toEqual([]);
      const id = listed[0]!.id;
      const result = await fetch(sync() + "/" + id, { method: "PUT", headers: auth, body: JSON.stringify({ enabled: true }) });
      expect(await result.json()).toMatchObject({ enabled: true, linked: 0 });
      expect(calls).toEqual(["Bearer initial-access"]);
      expect(google.requests).toHaveLength(1);
      await app.close();
      app = await startApp(options);
      expect((await accounts())[0]).toMatchObject({ id, enabled: true });
      expect((await post(sync() + "/" + id + "/run", {})).status).toBe(200);
      expect(calls.at(-1)).toBe("Bearer renewed-1");
      expect(google.requests).toHaveLength(2);
      expect(google.requests[1]!.has("contactsID")).toBe(false);
      const previous = app.mail.gmailContacts()[0]!;
      const staleBook = await previous.book();
      const conflict = app.mail.startGmail({ accountID, redirect, includeContacts: true });
      await expect(app.mail.finishGmail(conflict.state, "code", () => true)).rejects.toMatchObject({ status: 409 });
      expect(previous.active()).toBe(true);
      expect((await signIn({ accountID, includeContacts: true })).finish.status).toBe(200);
      expect((await accounts())[0]).toMatchObject({ id, enabled: true });
      expect(previous.active()).toBe(false);
      await expect(staleBook.list()).rejects.toMatchObject({ status: 409 });
      const mailOnly = await signIn({ accountID, includeContacts: false });
      expect(mailOnly.finish.status).toBe(200);
      expect(mailOnly.scopes).not.toContain(contactsScope);
      expect(await accounts()).toEqual([]);
      expect((await post(sync() + "/" + id + "/run", {})).status).toBe(404);
      expect((await signIn({ accountID, includeContacts: true })).finish.status).toBe(200);
      expect((await accounts())[0]?.enabled).toBe(false);
      await app.mail.removeAccount(accountID);
      expect(await accounts()).toEqual([]);
    } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it("rejects partial consent without saving credentials, and only offers joint access where sync exists", async () => {
    const app = await startApp({ mail: { googleFetch: provider().fetch } });
    try {
      const base = app.url + "/mail/v1/gmail/";
      const start = await post(base + "start", { ...client, redirect, includeContacts: true });
      const finish = await post(base + "finish", { state: start.body?.state, code: "code" });
      expect(finish.status).toBe(400);
      expect(finish.body?.error).toMatch(/both Gmail and Contacts/);
      expect(await app.mail.accounts()).toHaveLength(0);
      expect(app.mail.gmailContacts()).toHaveLength(0);
    } finally { await app.close(); }
    const disabled = await startApp({ caldav: false });
    try {
      const base = disabled.url + "/mail/v1/gmail/";
      expect((await post(base + "config", {})).body).not.toHaveProperty("contactsAvailable");
      expect((await post(base + "start", { ...client, redirect, includeContacts: true })).status).toBe(400);
    } finally { await disabled.close(); }
  });

  it("rejects insecure callbacks, wrong accounts, expired requests and missing Gmail consent", async () => {
    let now = 1;
    const google = provider();
    const oauth = new GmailOAuth(() => now, google.fetch);
    expect(() => oauth.begin({ ...client, redirect: "http://server.example.org/oauth/callback" })).toThrow();
    const request = oauth.begin({ ...client, redirect, email: "other@example.org" });
    await expect(oauth.finish(request.state, "code")).rejects.toThrow(/selected email/);
    const expired = oauth.begin({ ...client, redirect });
    now += 600_001;
    await expect(oauth.finish(expired.state, "code")).rejects.toThrow(/expired/);
    expect(google.requests.length).toBe(1);
    const noMail = new GmailOAuth(Date.now, async () => Response.json({ access_token: "no", refresh_token: "no", scope: "openid email" }));
    await expect(noMail.finish(noMail.begin({ ...client, redirect }).state, "code")).rejects.toThrow(/Grant Gmail/);
  });

  it("coalesces simultaneous refresh and never reuses a revoked account in a later session", async () => {
    const google = provider();
    const oauth = new GmailOAuth(Date.now, google.fetch);
    let active = true;
    const creds = oauth.credentials(ME, { client_id: client.clientID, client_secret: client.clientSecret, refresh_token: "offline-secret" },
      () => active, () => undefined);
    expect(await Promise.all([creds.accessToken!(), creds.accessToken!()])).toEqual(["renewed-1", "renewed-1"]);
    expect(google.requests).toHaveLength(1);
    active = false;
    await expect(creds.accessToken!()).rejects.toMatchObject({ kind: "auth" });
  });
});

it("offers user labels only, reports mixed selections and rejects unknown labels or missing messages", async () => {
  const { service, transport } = makeService();
  try {
    const box = transport.mailbox(ME);
    box.addFolder("Requests");
    box.addFolder("[Gmail]/Important");
    box.addFolder("Closed");
    for (const subject of ["One", "Two"]) await box.deliver({ from: "friend@example.org", subject, text: "Hello" });
    await service.addAccount(accountInput(ME, "secret", gmailSettings()));
    await until(async () => (await service.accounts())[0]?.state === "connected");
    const session: MailSession = [...transport.sessions][0]!;
    const flagged = new Set([1]);
    session.gmailLabels = async (folder, uids, _validity, change) => {
      expect(folder).toBe("INBOX");
      return uids.map(uid => {
        if (change?.add) flagged.add(uid);
        else if (change) flagged.delete(uid);
        return flagged.has(uid) ? ["Requests"] : [];
      });
    };
    const ids = (await service.threads()).threads.flatMap(t => t.messageIds);
    expect(ids).toHaveLength(2);
    expect(await service.gmailLabels(ids)).toEqual([{ name: "Closed", state: "none" }, { name: "Requests", state: "some" }]);
    expect((await service.gmailLabels(ids, { label: "Requests", add: true }))[1]?.state).toBe("all");
    expect((await service.gmailLabels(ids, { label: "Requests", add: false }))[1]?.state).toBe("none");
    await expect(service.gmailLabels(ids, { label: "INBOX", add: false })).rejects.toMatchObject({ status: 400 });
    await expect(service.gmailLabels([...ids, "missing"])).rejects.toMatchObject({ status: 409 });
  } finally { await service.close(); }
});

it("links only chosen chat services to one verified mailbox, including after restart and revocation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-tools-"));
  const transport = new GoogleTransport();
  transport.mailbox(ME, "");
  const docs = "https://www.googleapis.com/auth/documents";
  const selected = { service: "google-docs", key: crypto.randomUUID() };
  const google = provider([fullMail, contactsScope, docs].join(" "));
  let calls = 0;
  const googleFetch: typeof fetch = async (url, init) => {
    if (String(url) !== "https://docsmcp.googleapis.com/mcp/v1") return google.fetch(url, init);
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toMatch(/^Bearer (initial-access|renewed-1)$/);
    expect(String(init?.body)).not.toContain(selected.key);
    calls++;
    return Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
  };
  const opts = { db: join(dir, "server.sqlite"), mail: { transport, googleFetch } };
  let app = await startApp(opts);
  const route = (op: string) => app.url + "/mail/v1/gmail/" + op;
  try {
    const start = (workspace: object[], accountID?: string) => post(route("start"), {
      ...client, includeContacts: true, workspace, accountID, redirect: app.url + "/oauth/callback",
    });
    expect((await start([{ ...selected, service: "custom" }])).status).toBe(400);
    expect((await start([selected, selected])).status).toBe(400);
    const grant = await start([selected]);
    expect(new URL(String(grant.body?.url)).searchParams.get("scope")?.split(" ")).toEqual(["openid", "email", fullMail, contactsScope, docs]);
    const done = await post(route("finish"), { state: grant.body?.state, code: "code" });
    expect(done.status).toBe(200);
    const accountID = (await app.mail.accounts())[0]!.id;
    const status = (await post(route("config"), { accountID })).body;
    expect(status).toMatchObject({ workspaceServices: ["google-docs"], includeContacts: true });
    const request = { accountID, ...selected, message: { jsonrpc: "2.0", method: "tools/list", id: 1 } };
    const send = (input = {}) => post(route("workspace"), { ...request, ...input });
    expect((await post(route("workspace"), request, {})).status).toBe(401);
    expect((await send({ url: "https://example.org" })).status).toBe(400);
    expect((await send({ service: "google-tasks" })).status).toBe(403);
    expect((await send({ key: crypto.randomUUID() })).status).toBe(403);
    expect(calls).toBe(0);
    const result = await send();
    expect(result.body).toMatchObject({ status: 200, type: "application/json" });
    const visible = JSON.stringify([grant.body, done.body, status, result.body]);
    expect(visible).not.toContain(selected.key);
    expect(visible).not.toMatch(/initial-access|offline-secret|client-secret-fixture/);
    await app.close();
    app = await startApp(opts);
    expect((await send()).status).toBe(200);
    await app.mail.updateAccount(accountID, { paused: true });
    expect((await send()).status).toBe(403);
    await app.mail.updateAccount(accountID, { paused: false });
    const replace = await start([], accountID);
    expect((await post(route("finish"), { state: replace.body?.state, code: "new" })).status).toBe(200);
    expect((await send()).status).toBe(403);
    expect(calls).toBe(2);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

it("does not save a mailbox when Google omits a requested chat permission", async () => {
  const app = await startApp({ mail: { googleFetch: provider().fetch, transport: new GoogleTransport() } });
  try {
    const grant = app.mail.startGmail({ ...client, redirect, workspace: [{ service: "google-docs", key: crypto.randomUUID() }] });
    await expect(app.mail.finishGmail(grant.state, "code")).rejects.toMatchObject({ status: 400 });
    expect(await app.mail.accounts()).toEqual([]);
  } finally { await app.close(); }
});

it("Google Drive uses the mailbox sign-in for its file view, only with its own grant", async () => {
  const google = provider([fullMail, ...["drive.file", "drive.readonly", "documents"].map(s => "https://www.googleapis.com/auth/" + s)].join(" "));
  const files: string[] = [];
  const googleFetch: typeof fetch = async (url, init) => {
    if (!String(url).startsWith("https://www.googleapis.com/drive/")) return google.fetch(url, init);
    files.push(String(url));
    expect(new Headers(init?.headers).get("authorization")).toMatch(/^Bearer /);
    return Response.json({ files: [] });
  };
  const transport = new GoogleTransport();
  transport.mailbox(ME, "");
  const app = await startApp({ mail: { transport, googleFetch } });
  try {
    const drive = { service: "google-drive", key: crypto.randomUUID() }, docs = { service: "google-docs", key: crypto.randomUUID() };
    const grant = app.mail.startGmail({ ...client, redirect, workspace: [drive, docs] });
    const scopes = new URL(grant.url).searchParams.get("scope")!;
    expect(scopes).toContain("https://www.googleapis.com/auth/drive.readonly");
    await app.mail.finishGmail(grant.state, "code");
    const accountID = (await app.mail.accounts())[0]!.id;
    const url = "https://www.googleapis.com/drive/v3/files";
    const ask = (g: { service: string; key: string }) => app.mail.driveFile({ accountID, ...g, url }, new AbortController().signal);
    expect((await ask(drive)).status).toBe(200);
    await expect(ask(docs)).rejects.toMatchObject({ status: 403 });
    await expect(ask({ ...drive, key: docs.key })).rejects.toMatchObject({ status: 403 });
    await app.mail.updateAccount(accountID, { paused: true });
    await expect(ask(drive)).rejects.toMatchObject({ status: 403 });
    expect(files).toEqual([url]);
  } finally { await app.close(); }
});

it("binds a pending Google consent to its starting session without consuming another session’s code", async () => {
  const google = provider();
  const oauth = new GmailOAuth(Date.now, google.fetch);
  const { state } = oauth.begin({ ...client, redirect }, undefined, "first");
  await expect(oauth.finish(state, "code", "second")).rejects.toThrow("device");
  await expect(oauth.finish(state, "code")).rejects.toThrow("device");
  expect(google.requests).toHaveLength(0);
  await expect(oauth.finish(state, "code", "first")).resolves.toMatchObject({ email: ME });
  expect(google.requests).toHaveLength(1);
});

it("discards consent if the device was signed out during Google verification", async () => {
  const transport = new GoogleTransport();
  transport.mailbox(ME, "");
  const app = await startApp({ mail: { googleFetch: provider().fetch, transport } });
  try {
    const { state } = app.mail.startGmail({ ...client, redirect }, "first");
    await expect(app.mail.finishGmail(state, "code", undefined, "first", () => !transport.seen.length)).rejects.toMatchObject({ status: 403 });
    expect(await app.mail.accounts()).toEqual([]);
  } finally { await app.close(); }
});

it("requires explicit mail consent on the initial Google exchange", async () => {
  const oauth = new GmailOAuth(Date.now, async () => Response.json({ access_token: "fixture", refresh_token: "fixture" }));
  const { state } = oauth.begin({ ...client, redirect });
  await expect(oauth.finish(state, "code")).rejects.toThrow("Grant Gmail access");
});
