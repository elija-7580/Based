// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anmeldung für MCP-Clients wie claude.ai (mcp-oauth.ts): Entdecken, Registrieren, Zustimmen mit dem Based-Konto,
// Tokens auf Zeit, Erneuern mit Wechsel, Widerruf in Based und durch die App.
import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { openNodeDatabase } from "@based/sync/node";
import { OwnerDevices } from "../src/devices.js";
import { DOCUMENT_RETRY_MS, DOCUMENT_TTL_MS, isDocumentURL, MAX_DOCUMENTS_PER_MINUTE, type GetDocument } from "../src/mcp-client-document.js";
import { ACCESS_TTL_MS, MAX_OAUTH_CLIENTS, McpGrants, PENDING_CLIENT_MS, REFRESH_REUSE_GRACE_MS, redirectKey } from "../src/mcp-oauth.js";
import { auth, get, post, startApp, TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const LOGIN = "me@example.com", PASSWORD = "correct horse battery";
const VERIFIER = "v".repeat(64);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

let close: (() => Promise<void> | void) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

async function setup(clientDocument: GetDocument = async () => ({ status: 404, body: Buffer.alloc(0) })) {
  let now = 1_800_000_000_000;
  const app = await startApp({ db: ":memory:", nowMillis: () => now, clientDocument });
  close = () => app.close();
  const form = (path: string, fields: Record<string, string>) => fetch(app.url + path, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  const register = async (redirect_uris: string[], client_name = "Claude") => post(app.url + "/oauth/register", { client_name, redirect_uris }, {});
  const query = (client: string, extra: Record<string, string> = {}) => ({ response_type: "code", client_id: client, redirect_uri: CLAUDE, state: "s 1", code_challenge: CHALLENGE, code_challenge_method: "S256", resource: app.url + "/mcp", ...extra });
  const allow = async (client: string, extra: Record<string, string> = {}) => {
    const r = await form("/oauth/authorize", { ...query(client), decision: "allow", login: LOGIN, password: PASSWORD, ...extra });
    return { status: r.status, to: r.headers.get("location") ? new URL(r.headers.get("location")!) : undefined, text: await r.text() };
  };
  const token = async (fields: Record<string, string>) => { const r = await form("/oauth/token", fields); return { status: r.status, cache: r.headers.get("cache-control"), body: (await r.json()) as Record<string, string> }; };
  const mcp = (bearer?: string) => fetch(app.url + "/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(bearer ? { Authorization: "Bearer " + bearer } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  const account = () => post(app.url + "/account/v1/setup", { login: LOGIN, password: PASSWORD });
  return { app, form, register, query, allow, token, mcp, account, advance: (ms: number) => { now += ms; } };
}

it("tells an MCP client where sign-in starts and serves the discovery documents", async () => {
  const t = await setup();
  const r = await t.mcp();
  expect(r.status).toBe(401);
  expect(r.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${t.app.url}/.well-known/oauth-protected-resource/mcp"`);
  expect((await t.mcp("bdm_wrong")).headers.get("www-authenticate")).toContain('error="invalid_token"');
  // Andere Routen verraten nichts über die Anmeldung.
  expect((await fetch(t.app.url + "/devices")).headers.get("www-authenticate")).toBeNull();
  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
    expect((await get(t.app.url + path, {})).body).toMatchObject({ resource: t.app.url + "/mcp", authorization_servers: [t.app.url] });
  }
  const meta = (await get(t.app.url + "/.well-known/oauth-authorization-server", {})).body!;
  expect(meta).toMatchObject({
    issuer: t.app.url, authorization_endpoint: t.app.url + "/oauth/authorize", token_endpoint: t.app.url + "/oauth/token", registration_endpoint: t.app.url + "/oauth/register",
    code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], grant_types_supported: ["authorization_code", "refresh_token"],
  });
});

it("registers only the callbacks of Claude and ChatGPT and loopback addresses", async () => {
  const t = await setup();
  expect(redirectKey("http://localhost:3118/callback")).toBe(redirectKey("http://localhost:52001/callback"));
  expect(redirectKey("http://127.0.0.1:1/callback")).not.toBe(redirectKey("http://localhost:1/callback"));
  for (const bad of ["https://evil.example/cb", "https://claude.ai/api/mcp/auth_callback?x=1", "https://claude.ai.evil.example/api/mcp/auth_callback", "http://192.168.1.5/callback", "javascript:alert(1)", "https://chatgpt.com/connector/oauth/", "https://chatgpt.com/connector/oauth/a/b", "https://chatgpt.com/connector/oauth/a?x=1", "https://chatgpt.com/other", "https://chatgpt.com.evil.example/connector_platform_oauth_redirect", "http://user@localhost/callback"]) {
    expect(redirectKey(bad), bad).toBeUndefined();
    expect((await t.register([bad])).status, bad).toBe(400);
  }
  expect((await t.register([CLAUDE, "https://evil.example/cb"])).status).toBe(400);
  expect((await t.register([])).status).toBe(400);
  const ok = await t.register([CLAUDE]);
  expect(ok.status).toBe(201);
  expect(ok.body).toMatchObject({ client_name: "Claude", redirect_uris: [CLAUDE], token_endpoint_auth_method: "none" });
  expect(ok.body).not.toHaveProperty("client_secret");
});

it("asks for the Based account, never redirects to an address the app did not register", async () => {
  const t = await setup();
  const client = String((await t.register([CLAUDE], `<b>"Claude"</b>`)).body!.client_id);
  const page = (extra: Record<string, string> = {}) => fetch(t.app.url + "/oauth/authorize?" + new URLSearchParams(t.query(client, extra)), { redirect: "manual" });
  // Ohne Konto: Hinweis statt Formular.
  const none = await page();
  expect(none.status).toBe(409);
  expect(await none.text()).toContain("Create a Based account first");
  expect((await t.account()).status).toBe(201);
  const shown = await page();
  expect(shown.status).toBe(200);
  expect(shown.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect(shown.headers.get("cache-control")).toBe("no-store");
  const html = await shown.text();
  expect(html).toContain("&#60;b&#62;&#34;Claude&#34;&#60;/b&#62;");
  expect(html).not.toContain("<b>");
  expect(html).toContain("<strong>claude.ai</strong>");
  expect(html).toContain('name="state" value="s 1"');
  // Fremde Adresse oder fremde App: Seite mit Hinweis, keine Weiterleitung.
  for (const r of [await page({ redirect_uri: "https://evil.example/cb" }), await page({ client_id: "mcpc-unknown" })]) {
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
  }
  const stolen = await t.form("/oauth/authorize", { ...t.query(client), redirect_uri: "https://evil.example/cb", decision: "allow", login: LOGIN, password: PASSWORD });
  expect(stolen.status).toBe(400);
  expect(stolen.headers.get("location")).toBeNull();
  // Ohne PKCE geht es mit Fehler zurück zur App.
  const plain = await page({ code_challenge_method: "plain" });
  expect(plain.status).toBe(302);
  expect(new URL(plain.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
  expect(new URL((await page({ resource: "https://other.example/api" })).headers.get("location")!).searchParams.get("error")).toBe("invalid_target");
  // Falsches Passwort: Seite bleibt, kein Code.
  const wrong = await t.allow(client, { password: "not the password" });
  expect(wrong.status).toBe(401);
  expect(wrong.to).toBeUndefined();
  expect(wrong.text).toContain("Wrong email or password.");
  expect(wrong.text).not.toContain("not the password");
  const denied = await t.form("/oauth/authorize", { ...t.query(client), decision: "deny" });
  expect(new URL(denied.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
  const ok = await t.allow(client);
  expect(ok.status).toBe(302);
  expect(ok.to!.origin + ok.to!.pathname).toBe(CLAUDE);
  expect(ok.to!.searchParams.get("state")).toBe("s 1");
  expect(ok.to!.searchParams.get("code")).toMatch(/^[\w-]{43}$/);
  // Jede Antwort an die App nennt diesen Server, auch eine Absage (RFC 9207).
  for (const u of [ok.to!, new URL(denied.headers.get("location")!), new URL(plain.headers.get("location")!)]) expect(u.searchParams.get("iss")).toBe(t.app.url);
  // Vor dem Tausch steht noch nichts in der Geräteliste.
  expect((await get(t.app.url + "/devices")).body!.devices).toEqual([]);
});

it("locks the sign-in page after too many wrong passwords", async () => {
  const t = await setup();
  const client = String((await t.register([CLAUDE])).body!.client_id);
  await t.account();
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await t.allow(client, { password: "wrong password " + i })).status;
  expect(last).toBe(429);
  expect((await t.allow(client)).status).toBe(429);
});

it("turns a code into short-lived tokens that work on /mcp only, and rotates the refresh token", async () => {
  const t = await setup();
  const client = String((await t.register([CLAUDE])).body!.client_id);
  await t.account();
  const code = async () => (await t.allow(client)).to!.searchParams.get("code")!;
  const exchange = (c: string, extra: Record<string, string> = {}) => t.token({ grant_type: "authorization_code", code: c, code_verifier: VERIFIER, client_id: client, redirect_uri: CLAUDE, ...extra });
  // Falscher Prüfwert verbraucht den Code.
  const first = await code();
  expect((await exchange(first, { code_verifier: "w".repeat(64) })).body.error).toBe("invalid_grant");
  expect((await exchange(first)).body.error).toBe("invalid_grant");
  expect((await exchange(await code(), { client_id: "mcpc-other" })).status).toBe(401);
  expect((await exchange(await code(), { redirect_uri: "http://localhost/callback" })).body.error).toBe("invalid_grant");
  expect((await t.token({ grant_type: "password", client_id: client })).body.error).toBe("unsupported_grant_type");
  const late = await code();
  t.advance(6 * 60_000);
  expect((await exchange(late)).body.error).toBe("invalid_grant");

  const granted = await exchange(await code());
  expect(granted.status).toBe(200);
  expect(granted.cache).toBe("no-store");
  expect(granted.body).toMatchObject({ token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, scope: "mcp" });
  const { access_token: access, refresh_token: refresh } = granted.body as { access_token: string; refresh_token: string };
  expect(access).toMatch(/^bdm_/);
  expect(refresh).toMatch(/^bdr_/);
  // Wie ein Zugang aus „Connect AI apps“: nur POST /mcp, sichtbar und einzeln widerrufbar in der Liste.
  const listed = await t.mcp(access);
  expect(listed.status).toBe(200);
  expect(JSON.stringify(await listed.json())).toContain("search");
  for (const path of ["/devices", "/sync/v2/info", "/account/v1"]) expect((await get(t.app.url + path, { Authorization: "Bearer " + access })).status, path).toBe(403);
  expect((await t.mcp(refresh)).status).toBe(401);
  const apps = (await get(t.app.url + "/devices")).body!.devices as { id: string; name: string; scope?: string }[];
  expect(apps).toMatchObject([{ name: "Claude", scope: "mcp" }]);
  // Zweite Verbindung derselben App bekommt einen eigenen Namen.
  await exchange(await code());
  expect(((await get(t.app.url + "/devices")).body!.devices as { name: string }[]).map((d) => d.name)).toEqual(["Claude", "Claude 2"]);

  const renew = (r: string) => t.token({ grant_type: "refresh_token", refresh_token: r, client_id: client });
  const next = await renew(refresh);
  expect(next.status).toBe(200);
  expect(next.body.refresh_token).not.toBe(refresh);
  expect((await t.mcp(access)).status).toBe(401);
  expect((await t.mcp(next.body.access_token)).status).toBe(200);
  // Dasselbe Token gleich noch einmal (Antwort ging verloren oder zwei Anfragen zugleich): dieselbe Antwort noch einmal.
  const again = await renew(refresh);
  expect(again.status).toBe(200);
  expect([again.body.access_token, again.body.refresh_token]).toEqual([next.body.access_token, next.body.refresh_token]);
  expect((await t.mcp(next.body.access_token)).status).toBe(200);
  expect((await renew(refresh.replace("bdr_", "bdr_x"))).body.error).toBe("invalid_grant");
  // Zugangstoken läuft nach einer Stunde ab; Erneuern geht weiter.
  t.advance(ACCESS_TTL_MS + 1);
  expect((await t.mcp(next.body.access_token)).status).toBe(401);
  const third = await renew(next.body.refresh_token!);
  expect((await t.mcp(third.body.access_token)).status).toBe(200);
  // Nach der Kulanzzeit kommt das verbrauchte Token noch einmal: zwei Stellen hatten den Zugang, er endet ganz.
  t.advance(REFRESH_REUSE_GRACE_MS + 1);
  expect((await renew(again.body.refresh_token!)).body.error).toBe("invalid_grant");
  expect((await t.mcp(third.body.access_token)).status).toBe(401);
  expect((await renew(third.body.refresh_token!)).body.error).toBe("invalid_grant");
});

it("ends the whole connection when an old refresh token shows up after the grace time", async () => {
  const t = await setup();
  const client = String((await t.register([CLAUDE])).body!.client_id);
  await t.account();
  const first = (await t.token({ grant_type: "authorization_code", code: (await t.allow(client)).to!.searchParams.get("code")!, code_verifier: VERIFIER, client_id: client })).body;
  const renew = (r: string) => t.token({ grant_type: "refresh_token", refresh_token: r, client_id: client });
  const next = await renew(first.refresh_token!);
  t.advance(REFRESH_REUSE_GRACE_MS + 1);
  expect((await renew(first.refresh_token!)).body.error).toBe("invalid_grant");
  expect((await t.mcp(next.body.access_token)).status).toBe(401);
  expect((await renew(next.body.refresh_token!)).body.error).toBe("invalid_grant");
  const log = (await get(t.app.url + "/audit/v1")).body!.entries as { action: string; actor: { kind: string }; detail?: object }[];
  expect(log.filter((e) => e.action === "app_revoked")).toMatchObject([{ actor: { kind: "server" }, detail: { reason: "refresh_token_reused" } }]);
});

it("ends access when the app is removed in Based or disconnects itself", async () => {
  const t = await setup();
  const client = String((await t.register([CLAUDE])).body!.client_id);
  await t.account();
  const connect = async () => (await t.token({ grant_type: "authorization_code", code: (await t.allow(client)).to!.searchParams.get("code")!, code_verifier: VERIFIER, client_id: client })).body;
  const a = await connect(), b = await connect();
  const [first] = (await get(t.app.url + "/devices")).body!.devices as { id: string }[];
  expect((await fetch(`${t.app.url}/devices/${first!.id}`, { method: "DELETE", headers: auth })).status).toBe(200);
  expect((await t.mcp(a.access_token)).status).toBe(401);
  expect((await t.token({ grant_type: "refresh_token", refresh_token: a.refresh_token!, client_id: client })).body.error).toBe("invalid_grant");
  expect((await t.mcp(b.access_token)).status).toBe(200);
  expect((await t.form("/oauth/revoke", { token: b.refresh_token! })).status).toBe(200);
  expect((await t.mcp(b.access_token)).status).toBe(401);
  expect((await get(t.app.url + "/devices")).body!.devices).toEqual([]);
  expect((await t.form("/oauth/revoke", { token: "unknown" })).status).toBe(200);
  // „Überall abmelden“ beim Ändern des Passworts trennt auch verbundene Apps.
  const c = await connect();
  const pending = (await t.allow(client)).to!.searchParams.get("code")!;
  const changed = await post(t.app.url + "/account/v1/password", { current: PASSWORD, password: "another long password", signOutOthers: true });
  expect(changed.body).toMatchObject({ ok: true, signedOut: 1 });
  expect((await t.mcp(c.access_token)).status).toBe(401);
  // Eine Zustimmung von vorher lässt sich danach nicht mehr einlösen.
  expect((await t.token({ grant_type: "authorization_code", code: pending, code_verifier: VERIFIER, client_id: client })).body.error).toBe("invalid_grant");
  expect((await get(t.app.url + "/devices")).body!.devices).toEqual([]);
  // Das Haupt-Token bleibt, wie es war.
  expect((await t.mcp(TOKEN)).status).toBe(200);
});

it("lets Claude Code return to any loopback port", async () => {
  const t = await setup();
  const client = String((await t.register(["http://localhost/callback", "http://127.0.0.1/callback"], "Claude Code")).body!.client_id);
  await t.account();
  const ok = await t.allow(client, { redirect_uri: "http://localhost:53124/callback" });
  expect(ok.to!.host).toBe("localhost:53124");
  expect((await t.allow(client, { redirect_uri: "http://localhost:53124/other" })).status).toBe(400);
  const granted = await t.token({ grant_type: "authorization_code", code: ok.to!.searchParams.get("code")!, code_verifier: VERIFIER, client_id: client, redirect_uri: "http://localhost:53124/callback" });
  expect(granted.status).toBe(200);
});

it("keeps approved apps and other addresses' registrations when one address registers many", async () => {
  let now = 1_800_000_000_000;
  const db = openNodeDatabase(":memory:"), devices = new OwnerDevices(db);
  const grants = new McpGrants(db, devices, () => now++);
  const approved = grants.register("Claude", [CLAUDE], "a")!;
  grants.code(approved, CLAUDE, CHALLENGE);
  const waiting = grants.register("Claude", [CLAUDE], "b")!;
  for (let i = 0; i < MAX_OAUTH_CLIENTS * 2; i++) grants.register("Other", [CLAUDE], "c");
  expect(grants.client(approved.id)).toBeDefined();
  expect(grants.client(waiting.id)).toBeDefined();
  expect(db.all("SELECT id FROM mcp_oauth_clients WHERE approved IS NULL")).toHaveLength(MAX_OAUTH_CLIENTS);
  // Nach einer Woche ohne Zustimmung geht ein Eintrag; ein erlaubter bleibt, auch nach einem Neustart.
  now += PENDING_CLIENT_MS;
  new McpGrants(db, devices, () => now).register("Later", [CLAUDE], "b");
  expect(grants.client(approved.id)).toBeDefined();
  expect(db.all("SELECT id FROM mcp_oauth_clients")).toHaveLength(2);
});

it("takes over connected apps from a table without the approval column", () => {
  const db = openNodeDatabase(":memory:"), devices = new OwnerDevices(db);
  db.exec("CREATE TABLE mcp_oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirects TEXT NOT NULL, created REAL NOT NULL)");
  db.exec("CREATE TABLE mcp_oauth_tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, device TEXT NOT NULL, client TEXT NOT NULL, expires REAL NOT NULL, spent REAL)");
  for (const id of ["used", "unused"]) db.run("INSERT INTO mcp_oauth_clients VALUES(?, 'Claude', ?, 1)", [id, JSON.stringify([CLAUDE])]);
  db.run("INSERT INTO mcp_oauth_tokens VALUES('h', 'refresh', 'd', 'used', 9e15, NULL)");
  const grants = new McpGrants(db, devices);
  grants.register("New", [CLAUDE]);
  expect(grants.client("used")).toBeDefined();
  expect(grants.client("unused")).toBeUndefined();
});

it("keeps the connection when two renewals overlap and the first answer arrives last, also after a restart in between", () => {
  let now = 1_800_000_000_000;
  const db = openNodeDatabase(":memory:"), devices = new OwnerDevices(db, () => now);
  const grants = new McpGrants(db, devices, () => now), app = grants.register("Claude", [CLAUDE])!;
  const first = grants.exchange({ code: grants.code(app, CLAUDE, CHALLENGE), verifier: VERIFIER, client: app.id, redirect: CLAUDE })!;
  const late = grants.refresh(first.refresh_token, app.id)!, early = grants.refresh(first.refresh_token, app.id)!;
  // Die App arbeitet mit der Antwort weiter, die zuerst da war, und erneuert noch einmal; dann kommt die andere an.
  const used = grants.refresh(early.refresh_token, app.id)!;
  now += 1_000;
  const after = grants.refresh(late.refresh_token, app.id);
  expect(after?.refresh_token).toBe(used.refresh_token);
  expect(grants.device(used.access_token)).toBeDefined();
  // Nach einem Neustart fehlt das Gemerkte: dann gibt es wie bisher ein weiteres Paar.
  expect(new McpGrants(db, devices, () => now).refresh(late.refresh_token, app.id)).toBeDefined();
  // Ein entfernter Zugang bekommt auch in der Kulanzzeit nichts mehr.
  devices.remove(grants.device(used.access_token)!);
  expect(grants.refresh(late.refresh_token, app.id)).toBeUndefined();
  db.close();
});

const CHATGPT = "https://chatgpt.com/connector_platform_oauth_redirect", CHATGPT_ID = "https://chatgpt.com/oauth/client.json";
const chatgpt = (over: Record<string, unknown> = {}) => Buffer.from(JSON.stringify({ client_id: CHATGPT_ID, client_name: "ChatGPT", redirect_uris: [CHATGPT, "https://elsewhere.example/cb"], token_endpoint_auth_method: "private_key_jwt", ...over }));

it("lets ChatGPT register and return to its fixed address or the one per connection", async () => {
  const t = await setup();
  await t.account();
  for (const redirect of [CHATGPT, "https://chatgpt.com/connector/oauth/abc_DEF-123"]) {
    const client = String((await t.register([redirect], "ChatGPT")).body!.client_id);
    const { to } = await t.allow(client, { redirect_uri: redirect });
    expect(to!.origin + to!.pathname).toBe(redirect);
    const made = await t.token({ grant_type: "authorization_code", code: to!.searchParams.get("code")!, code_verifier: VERIFIER, client_id: client, redirect_uri: redirect, resource: t.app.url + "/mcp" });
    expect((await t.mcp(made.body.access_token)).status).toBe(200);
  }
});

it("connects an app that identifies itself with an address, and renews without loading it again", async () => {
  let loads = 0, online = true;
  const t = await setup(async (url) => { loads++; if (!online) throw new Error("offline"); return url === CHATGPT_ID ? { status: 200, body: chatgpt() } : { status: 404, body: Buffer.alloc(0) }; });
  await t.account();
  const meta = (await get(t.app.url + "/.well-known/oauth-authorization-server", {})).body!;
  expect(meta).toMatchObject({ client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true, issuer: t.app.url });
  const page = (extra: Record<string, string>) => fetch(t.app.url + "/oauth/authorize?" + new URLSearchParams(t.query(CHATGPT_ID, extra)), { redirect: "manual" });
  const html = await (await page({ redirect_uri: CHATGPT })).text();
  expect(html).toContain("Connect ChatGPT to Based");
  expect(html).toContain("identifies itself as <strong>chatgpt.com</strong>");
  // Im Dokument, aber keine erlaubte Adresse; und erlaubt, aber nicht im Dokument.
  for (const redirect_uri of ["https://elsewhere.example/cb", CLAUDE]) {
    const r = await page({ redirect_uri });
    expect([r.status, r.headers.get("location")]).toEqual([400, null]);
  }
  const { to } = await t.allow(CHATGPT_ID, { redirect_uri: CHATGPT });
  expect(to!.searchParams.get("iss")).toBe(t.app.url);
  expect(loads).toBe(1);
  const made = await t.token({ grant_type: "authorization_code", code: to!.searchParams.get("code")!, code_verifier: VERIFIER, client_id: CHATGPT_ID, redirect_uri: CHATGPT });
  expect((await t.mcp(made.body.access_token)).status).toBe(200);
  expect((await get(t.app.url + "/devices")).body!.devices).toMatchObject([{ name: "ChatGPT" }]);
  online = false;
  t.advance(DOCUMENT_TTL_MS + 1);
  const next = await t.token({ grant_type: "refresh_token", refresh_token: made.body.refresh_token!, client_id: CHATGPT_ID });
  expect(next.status).toBe(200);
  expect(loads).toBe(1);
  // Einmal erlaubt: ein zweites Verbinden geht auch, wenn die Beschreibung gerade nicht zu holen ist.
  expect((await page({ redirect_uri: CHATGPT })).status).toBe(200);
});

it("refuses a description that does not match its address and limits how often it loads one", async () => {
  for (const bad of ["http://chatgpt.com/oauth/client.json", "https://chatgpt.com/", "https://chatgpt.com/a#b", "https://u:p@chatgpt.com/a", "https://chatgpt.com:8443/a", "https://chatgpt.com/a/../b", "https://CHATGPT.com/a", 5]) expect(isDocumentURL(bad), String(bad)).toBe(false);
  let loads = 0, answer = { status: 200, body: chatgpt({ client_id: "https://chatgpt.com/other.json" }) };
  const t = await setup(async () => { loads++; return answer; });
  await t.account();
  const open = async (id = CHATGPT_ID) => (await fetch(t.app.url + "/oauth/authorize?" + new URLSearchParams(t.query(id, { redirect_uri: CHATGPT })), { redirect: "manual" })).status;
  for (const next of [answer, { status: 302, body: chatgpt() }, { status: 200, body: Buffer.from("<html>") }, { status: 200, body: chatgpt({ redirect_uris: [] }) }, { status: 200, body: chatgpt({ client_secret: "x" }) }, { status: 200, body: chatgpt({ token_endpoint_auth_method: "client_secret_post" }) }, { status: 200, body: chatgpt({ pad: "x".repeat(70_000) }) }]) {
    answer = next;
    expect(await open()).toBe(400);
    expect(await open()).toBe(400); // gemerkt, nicht noch einmal geholt
    t.advance(DOCUMENT_RETRY_MS + 1);
  }
  expect(loads).toBe(7);
  answer = { status: 200, body: chatgpt() };
  for (let i = 0; i < MAX_DOCUMENTS_PER_MINUTE + 10; i++) await open(`https://chatgpt.com/oauth/${i}/client.json`);
  expect(loads).toBe(7 + MAX_DOCUMENTS_PER_MINUTE);
  expect((await t.token({ grant_type: "refresh_token", refresh_token: "bdr_x", client_id: CHATGPT_ID })).status).toBe(401);
});
