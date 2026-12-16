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
import { get, post, startApp } from "./helpers.js";
import { accountInput, makeService, ME, until } from "./mail-helpers.js";

const client = { clientID: "mock.apps.googleusercontent.com", clientSecret: "client-secret-fixture" };
const redirect = "http://127.0.0.1:4999/oauth/callback";
const fullMail = "https://mail.google.com/";
function provider() {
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
    return Response.json({ access_token: "initial-access", refresh_token: "offline-secret", expires_in: 3600, scope: fullMail });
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
      const saved = app.mail.store.sealedPassword(account.id)!;
      expect(saved[0]).toBe(2);
      expect(Buffer.from(saved).toString()).not.toMatch(/offline-secret|client-secret-fixture|initial-access/);
      const exchange = google.requests[0]!;
      expect(exchange.get("client_secret")).toBe(client.clientSecret);
      expect(exchange.get("code")).toBe("mock-code");
      expect(createHash("sha256").update(exchange.get("code_verifier")!).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
      expect((await post(base + "finish", finish)).status).toBe(400);
      expect((await post(base + "config", { accountID: account.id })).body).toEqual({ configured: true });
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
