// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tresore anbinden (src/vaults.ts) mit nachgestellten Gegenstellen; gegen echte Programme prüft vaults-real.test.ts.
// Es zählt: Werte kommen frisch aus dem Tresor, gehen nur an ihr Ziel und stehen weder in der Datei noch in einer Antwort.
import { createDecipheriv, generateKeyPairSync, randomUUID, webcrypto } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@1password/sdk";
import ssh from "ssh2";
import { afterEach, describe, expect, it } from "vitest";
import { tidyKey } from "../src/secrets-net.js";
import { SharedAccounts } from "../src/shared-accounts.js";
import { openEnvelope, paddedCoseKey, xaesKey } from "../src/vault-cose.js";
import { placesOf, vaultURL } from "../src/vault-net.js";
import { openOnePassword } from "../src/vault-onepassword.js";
import { account, sealed } from "./bitwarden-account.js";
import { startApp, TOKEN } from "./helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

type Handler = (url: URL, init: RequestInit) => { status?: number; body?: unknown } | undefined;
/** Mehrere Dienste hinter einem `fetch`; was keiner kennt, ist nicht erreichbar. */
function net(...handlers: Handler[]) {
  const seen: { url: string; headers: Headers; body: string }[] = [];
  const request = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input as string);
    seen.push({ url: url.href, headers: new Headers(init.headers), body: typeof init.body === "string" ? init.body : "" });
    for (const h of handlers) { const r = h(url, init); if (r) return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status ?? 200, headers: { "Content-Type": "application/json" } }); }
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  return { request, seen };
}
async function setup(...handlers: Handler[]) {
  const dir = mkdtempSync(join(tmpdir(), "based-vaults-"));
  cleanup.push(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "c.json"), keyFile = join(dir, "c.key"), n = net(...handlers);
  const open = () => new SharedAccounts({ file, keyFile, fetch: n.request });
  const shared = open(), app = await startApp({ scheduleEvery: false, shared });
  cleanup.push(() => app.close());
  const send = async (path: string, method = "GET", body?: unknown, token = TOKEN) => {
    const r = await fetch(`${app.url}${path.startsWith("/audit") ? "" : "/secrets/v1"}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten vieler Routen, im Test frei gelesen
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  return { shared, open, send, seen: n.seen, disk: () => readFileSync(file, "utf8") };
}

const EMAIL = "Me@Example.com", MASTER = "correct horse battery";
async function vaultwarden() {
  const me = await account(EMAIL.toLowerCase(), MASTER, { kdf: 0, kdfIterations: 5000 }), org = Buffer.alloc(64, 7), item = Buffer.alloc(64, 9), clientId = `user.${randomUUID()}`;
  const state = { secret: "client-secret-1", password: "hunter-2-old", logins: 0 };
  const e = (v: string, key = me.user) => sealed(v, key), id = { web: randomUUID(), team: randomUUID(), ask: randomUUID(), card: randomUUID(), gone: randomUUID() };
  const ciphers = () => [
    { Id: id.web, Type: 1, Name: e("Shop API", item), Key: sealed(item, me.user), FolderId: "f1", Reprompt: 0, Login: { Username: e("admin", item), Password: e(state.password, item), Uris: [{ Uri: e("https://api.shop.example/login", item) }, { Uri: e("androidapp://com.shop", item) }] }, Fields: [{ Type: 1, Name: e("Token", item), Value: e("tok-1", item) }, { Type: 0, Name: e("Region", item), Value: e("eu", item) }] },
    { Id: id.team, Type: 1, Name: e("Team login", org), OrganizationId: "o1", Reprompt: 0, Login: { Password: e("team-pass", org) } },
    { Id: id.ask, Type: 1, Name: e("Ask again"), Reprompt: 1, Login: { Password: e("x") } },
    { Id: id.card, Type: 3, Name: e("Card"), Reprompt: 0 },
    { Id: id.gone, Type: 1, Name: e("Old"), Reprompt: 0, DeletedDate: "2026-01-01", Login: { Password: e("x") } },
  ];
  const profile = { Email: EMAIL, PrivateKey: me.privateKey, Organizations: [{ Id: "o1", Name: "Team", Key: me.share(org) }] };
  const handler: Handler = (url, init) => {
    if (url.host !== "vault.example.com") return undefined;
    if (url.pathname === "/identity/connect/token") {
      state.logins++;
      const form = new URLSearchParams(init.body as string);
      return form.get("client_id") === clientId && form.get("client_secret") === state.secret ? { body: { access_token: `t-${state.secret}`, expires_in: 7200, Key: me.key, Kdf: 0, KdfIterations: 5000 } } : { status: 400, body: { error: "invalid_client" } };
    }
    if (new Headers(init.headers).get("authorization") !== `Bearer t-${state.secret}`) return { status: 401 };
    if (url.pathname === "/api/accounts/profile") return { body: profile };
    if (url.pathname === "/api/sync") return { body: { Profile: profile, Folders: [{ Id: "f1", Name: e("Work") }], Ciphers: ciphers() } };
    const one = ciphers().find((c) => url.pathname === `/api/ciphers/${c.Id}`);
    return one ? { body: one } : { status: 404 };
  };
  return { handler, state, id, grant: { kind: "bitwarden", label: "Vaultwarden", url: "https://vault.example.com/#/login", clientId, clientSecret: state.secret, password: MASTER } };
}
const shop: Handler = (url, init) => (url.host === "api.shop.example" ? { body: { path: url.pathname, got: new Headers(init.headers).get("authorization") } } : undefined);

describe("Vaultwarden und Bitwarden", () => {
  it("verbinden, aussuchen, benutzen: der Wert kommt jedes Mal frisch und steht nirgends", async () => {
    const vw = await vaultwarden(), { send, shared, open, seen, disk } = await setup(vw.handler, shop);
    const vault = await send("/vaults", "POST", vw.grant);
    expect(vault).toMatchObject({ status: 200, body: { kind: "bitwarden", label: "Vaultwarden", url: "https://vault.example.com", account: EMAIL } });
    const items = await send(`/vaults/${vault.body.id}/items`);
    expect(items.body).toEqual({ cut: false, entries: [
      { id: vw.id.web, name: "Shop API", user: "admin", places: [{ via: "https", host: "api.shop.example" }], where: "Work" },
      { id: vw.id.team, name: "Team login", places: [], where: "Team" },
    ] });
    const fields = await send(`/vaults/${vault.body.id}/fields`, "POST", { item: vw.id.web });
    expect(fields.body.fields).toEqual([{ id: "password", label: "Password" }, { id: "field:1:Token", label: "Token" }]);

    const from = { vault: vault.body.id, item: vw.id.web, field: "password" };
    const saved = await send("", "POST", { label: "Shop", target: { via: "https", host: "api.shop.example" }, from });
    expect(saved).toMatchObject({ status: 200, body: { kind: "token", free: false, from: { vault: "Vaultwarden", item: "Shop API", field: "Password" } } });
    const read = () => shared.secrets.call("secret_get", { access: "Shop", path: "/orders" });
    // Der Dienst spiegelt die Anmeldung zurück; auch dann sieht der Agent sie nicht.
    expect((await read()).text).toContain('"got":"Bearer [hidden]"');
    expect(seen.at(-1)!.headers.get("authorization")).toBe("Bearer hunter-2-old");
    vw.state.password = "hunter-3-new";
    expect((await read()).text).toContain("[hidden]");
    expect(seen.at(-1)!.headers.get("authorization")).toBe("Bearer hunter-3-new");
    // Nur eine Anmeldung am Tresor, nicht eine je Aufruf.
    expect(vw.state.logins).toBe(2);
    expect((await open().secrets.call("secret_get", { access: "Shop", path: "/" })).isError).toBe(false);

    const state = JSON.stringify((await send("")).body), list = (await shared.secrets.call("secret_list", {})).text;
    for (const text of [disk(), state, list, JSON.stringify([items, fields, saved])]) for (const secret of ["hunter-", MASTER, vw.state.secret, "tok-1"]) expect(text).not.toContain(secret);
    // Die KI erfährt nichts über den Tresor. Das Master-Passwort hat Based nie verlassen.
    expect(list).not.toMatch(/vault|Shop API/i);
    for (const r of seen) expect(decodeURIComponent(r.body)).not.toContain(MASTER);
  });

  it("nimmt der Tresor die Anmeldung nicht mehr an, steht es dort, und neu verbinden behält die Zugänge", async () => {
    const vw = await vaultwarden(), { send, shared } = await setup(vw.handler, shop);
    const { body: vault } = await send("/vaults", "POST", vw.grant);
    await send("", "POST", { label: "Shop", target: { via: "https", host: "api.shop.example" }, from: { vault: vault.id, item: vw.id.web, field: "field:1:Token" } });
    vw.state.secret = "client-secret-2";
    expect(await shared.secrets.call("secret_get", { access: "Shop", path: "/" })).toMatchObject({ isError: true, text: expect.stringContaining("no longer accepts this sign-in") });
    expect((await send("")).body.vaults).toMatchObject([{ id: vault.id, signIn: true }]);
    expect(await send(`/vaults/${vault.id}`, "PUT", vw.grant)).toMatchObject({ status: 401, body: { field: "clientSecret" } });
    expect((await send(`/vaults/${vault.id}`, "PUT", { ...vw.grant, clientSecret: vw.state.secret })).status).toBe(200);
    expect((await send("")).body.vaults[0].signIn).toBeUndefined();
    expect((await shared.secrets.call("secret_get", { access: "Shop", path: "/" })).isError).toBe(false);
  });

  it("trennen nimmt die Zugänge daraus mit, eigene bleiben; Einträge mit Nachfrage gibt es nicht", async () => {
    const vw = await vaultwarden(), { send, shared } = await setup(vw.handler, shop);
    const { body: vault } = await send("/vaults", "POST", vw.grant), target = (host: string) => ({ via: "https", host });
    await send("", "POST", { label: "Own", target: target("own.example.com"), value: "own-token" });
    await send("", "POST", { label: "Shop", target: target("api.shop.example"), from: { vault: vault.id, item: vw.id.team, field: "password" } });
    for (const item of [vw.id.ask, vw.id.gone, vw.id.card, randomUUID()]) expect((await send(`/vaults/${vault.id}/fields`, "POST", { item })).status).toBe(404);
    expect((await send(`/vaults/${vault.id}`, "DELETE")).status).toBe(200);
    expect((await send("")).body).toMatchObject({ vaults: [], saved: [{ label: "Own" }] });
    expect((await shared.secrets.call("secret_get", { access: "Shop", path: "/" })).isError).toBe(true);
    const { body: log } = await send("/audit/v1");
    expect((log.entries as { action: string; detail?: { kind?: string } }[]).filter((x) => x.detail?.kind === "vault").map((x) => x.action).sort()).toEqual(["connection_added", "connection_removed"]);
  });

  it("sagt, was nicht stimmt, und legt dann nichts ab", async () => {
    const vw = await vaultwarden(), { send } = await setup(vw.handler), add = (more: object) => send("/vaults", "POST", { ...vw.grant, ...more });
    expect(await add({ password: "wrong" })).toMatchObject({ status: 401, body: { field: "password", error: "The master password is not right." } });
    expect(await add({ clientSecret: "wrong" })).toMatchObject({ status: 401, body: { field: "clientSecret" } });
    expect(await add({ clientId: "organization.1" })).toMatchObject({ status: 400, body: { field: "clientId" } });
    expect(await add({ url: "http://vault.example.com" })).toMatchObject({ status: 400, body: { field: "url", error: expect.stringContaining("Use https") } });
    expect(await add({ url: "https://nobody.example.com" })).toMatchObject({ status: 502, body: { field: "url" } });
    expect((await send("")).body.vaults).toEqual([]);
    expect((await send("/vaults", "POST", vw.grant, "wrong-token-wrong-token")).status).toBe(401);
  });

  it("öffnet die neue Verschlüsselung (COSE)", () => {
    // Prüfwerte aus https://github.com/bitwarden/sdk-internal (GPL-3.0), crates/bitwarden-vault/src/cipher/blob/v1.rs.
    const cek = "pQEEAlBqlZpO8adnuQ/yGgGMfkzFAwMEgQQgWCD55+AbYHk2ymJGpP0aMwzUVGg2Yt6ZJuPA5o4aLWexrAQEBAQ=";
    const envelope = "g1hHpQEDA3gjYXBwbGljYXRpb24veC5iaXR3YXJkZW4uY2Jvci1wYWRkZWQEUGqVmk7xp2e5D/IaAYx+TMU6AAE4gQI6AAE4gAGhBUwJ4TzekCspCMVPjshZAUtpSZuvn2qgDLC1A0ZWiO4cxKJ/I1Xo1dMeqXpMPwBtXmV/wiOe9korAocRWsDM52BwEHJEXQa1hOi70IlD6y4awMjUgjoNNtRqgr4MHRjcs/muGA7OL6GDiZZJMBM7coRY21jtIDu8Iedcf0ExsrSAWJ0KcNAZCRzs99fAY9F2bBBZfxdKulRL9sfVp+ClgWjXTpPHyX1Rj22G+IiA4a+mL6H8Ofv898HTUH8ia7jyoloT/1ZiQZk5Ma1OLz/viy8HIgbF5G66bJTCDoggDZyW27x8Uz1NKAsxXh0XbwRCGXTZqTyE6O4jP6lEaDj/K9kVxsYXAY4GzlfIiL3Ui3WzPDHxNhJ0vBZne1lL8/XMeDM1PDWrnx8iqSW7W/Nj54QZ5aBeTehoOLziNH7gkNH3VUp1gsGyFwmwTq399GqeP5uFEfv8I3LXP4wW";
    const key = paddedCoseKey(Buffer.from(cek, "base64")), message = Buffer.from(envelope, "base64");
    expect(openEnvelope(message, key)).toMatchObject({ version: "1", content: { name: "Test SSH Key", typeData: { type: "sshKey", privateKey: expect.stringContaining("BEGIN OPENSSH") } } });
    message[message.length - 1]! ^= 1;
    expect(() => openEnvelope(message, key)).toThrow();
    // XAES-256-GCM: Prüfwert von https://c2sp.org/XAES-256-GCM.
    const nonce = Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWX"), out = Buffer.from("ce546ef63c9cc60765923609b33a9a1974e96e52daf2fcf7075e2271", "hex");
    const d = createDecipheriv("aes-256-gcm", xaesKey(Buffer.alloc(32, 1), nonce), nonce.subarray(12)).setAuthTag(out.subarray(12));
    expect(Buffer.concat([d.update(out.subarray(0, 12)), d.final()]).toString()).toBe("XAES-256-GCM");
  });
});

describe("1Password", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519"), pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  it("Connect-Server: Zugang mit Benutzername und SSH-Schlüssel", async () => {
    const connect: Handler = (url, init) => {
      if (url.host !== "connect.lan:8080") return undefined;
      if (new Headers(init.headers).get("authorization") !== "Bearer connect-token") return { status: 401 };
      if (url.pathname === "/v1/vaults") return { body: [{ id: "v1", name: "Servers" }] };
      if (url.pathname === "/v1/vaults/v1/items") return { body: [{ id: "i1", title: "Web box", category: "SERVER", urls: [{ href: "ssh://box.example.com:2222" }] }, { id: "i2", title: "Visa", category: "CREDIT_CARD" }] };
      if (url.pathname === "/v1/vaults/v1/items/i1") return { body: { id: "i1", title: "Web box", category: "SERVER", urls: [{ href: "ssh://box.example.com:2222" }], fields: [{ id: "username", type: "STRING", purpose: "USERNAME", value: "deploy" }, { id: "password", type: "CONCEALED", purpose: "PASSWORD", label: "password", value: "p-1" }, { id: "k", type: "SSHKEY", label: "private key", value: pem }, { id: "notesPlain", type: "STRING", purpose: "NOTES", value: "hello" }] } };
      return { status: 404 };
    };
    const { send } = await setup(connect);
    expect(await send("/vaults", "POST", { kind: "onepassword-connect", label: "1Password", url: "http://connect.lan:8080", token: "nope" })).toMatchObject({ status: 401, body: { field: "token" } });
    const { body: vault } = await send("/vaults", "POST", { kind: "onepassword-connect", label: "1Password", url: "http://connect.lan:8080/", token: "connect-token" });
    expect((await send(`/vaults/${vault.id}/items`)).body.entries).toEqual([{ id: "v1/i1", name: "Web box", places: [{ via: "ssh", host: "box.example.com", port: 2222 }], where: "Servers" }]);
    expect((await send(`/vaults/${vault.id}/fields`, "POST", { item: "v1/i1" })).body).toEqual({ user: "deploy", places: [{ via: "ssh", host: "box.example.com", port: 2222 }], fields: [{ id: "password", label: "password" }, { id: "k", label: "private key", key: true }] });
    expect((await send(`/vaults/${vault.id}/fields`, "POST", { item: "v1/../../x" })).status).toBe(404);
  });

  it("Service Account: über das SDK, und seine Fehler in Klartext", async () => {
    let fail: Error | undefined;
    const client = { vaults: { list: async () => { if (fail) throw fail; return [{ id: "v1", title: "Agents" }]; } }, items: {
      list: async () => [{ id: "i1", title: "Hetzner", category: "ApiCredentials", websites: [{ url: "https://api.hetzner.cloud" }] }],
      get: async () => ({ id: "i1", title: "Hetzner", category: "ApiCredentials", notes: "", websites: [{ url: "https://api.hetzner.cloud" }], fields: [{ id: "username", title: "username", fieldType: "Text", value: "me" }, { id: "credential", title: "credential", fieldType: "Concealed", value: "tok-9" }] }),
    } } as unknown as Client;
    const vault = openOnePassword({ token: "ops_x" }, async () => client), n = { fetch };
    expect(await vault.list(n)).toEqual([{ id: "v1/i1", name: "Hetzner", places: [{ via: "https", host: "api.hetzner.cloud" }], where: "Agents" }]);
    expect(await vault.read("v1/i1", n)).toEqual({ name: "Hetzner", user: "me", places: [{ via: "https", host: "api.hetzner.cloud" }], fields: [{ id: "credential", label: "credential", value: "tok-9", hidden: true }] });
    for (const [error, status] of [["the account's rate limit has been exceeded", 429], ["invalid service account token", 401], ["error sending request", 502]] as const) {
      fail = new Error(error);
      await expect(vault.list(n)).rejects.toMatchObject({ status });
    }
    // Das echte SDK lehnt ein erfundenes Token ab, ohne dass etwas hängen bleibt.
    await expect(openOnePassword({ token: "ops_invalid" }).list(n)).rejects.toMatchObject({ status: 401 });
  });

  it("macht aus PKCS#8 einen Schlüssel, den SSH versteht", async () => {
    const parsed = ssh.utils.parseKey(tidyKey(pem)) as ssh.ParsedKey, text = Buffer.from("x");
    expect(parsed.type).toBe("ssh-ed25519");
    const spki = await webcrypto.subtle.importKey("spki", publicKey.export({ type: "spki", format: "der" }), "Ed25519", false, ["verify"]);
    expect(await webcrypto.subtle.verify("Ed25519", spki, new Uint8Array(parsed.sign(text) as Buffer), text)).toBe(true);
    for (const pair of [generateKeyPairSync("rsa", { modulusLength: 2048 }), generateKeyPairSync("ec", { namedCurve: "P-256" })]) expect(ssh.utils.parseKey(tidyKey(pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString()))).not.toBeInstanceOf(Error);
  });
});

describe("HashiCorp Vault, OpenBao und Infisical", () => {
  it("KV: Ordner durchgehen, Benutzer und Adresse erkennen", async () => {
    const data: Record<string, unknown> = { "/v1/sys/internal/ui/mounts/kv": { type: "kv", options: { version: "2" } }, "/v1/kv/metadata/?list=true": { keys: ["app", "servers/"] }, "/v1/kv/metadata/servers/?list=true": { keys: ["web"] },
      "/v1/kv/data/servers/web": { data: { username: "root", host: "web.example.com", password: "p", port: 22 }, metadata: {} } };
    const { send, seen } = await setup((url, init) => {
      if (url.host !== "bao.example.com") return undefined;
      if (new Headers(init.headers).get("x-vault-token") !== "hvs.1") return { status: 403 };
      const hit = data[url.pathname + url.search];
      return hit ? { body: { data: hit } } : { status: 404 };
    });
    const grant = { kind: "kv", label: "OpenBao", url: "bao.example.com", mount: "/kv/", token: "hvs.1" };
    expect(await send("/vaults", "POST", { ...grant, token: "no" })).toMatchObject({ status: 403, body: { field: "mount" } });
    const { body: vault } = await send("/vaults", "POST", grant);
    expect((await send(`/vaults/${vault.id}/items`)).body.entries).toEqual([{ id: "app", name: "app", places: [] }, { id: "servers/web", name: "web", places: [], where: "servers" }]);
    expect((await send(`/vaults/${vault.id}/fields`, "POST", { item: "servers/web" })).body).toEqual({ user: "root", places: [{ via: "https", host: "web.example.com" }], fields: [{ id: "password", label: "password" }] });
    // Der Token wird verlängert, wenn er benutzt wird, aber nicht bei jedem Aufruf.
    expect(seen.filter((r) => r.url.endsWith("/auth/token/renew-self"))).toHaveLength(2);
    // Neu anmelden fragt nur nach dem Token: wo gesucht wird, bleibt.
    expect((await send(`/vaults/${vault.id}`, "PUT", { kind: "kv", label: "x", token: "hvs.1" })).body).toMatchObject({ id: vault.id, label: "OpenBao", url: "https://bao.example.com" });
    expect((await send(`/vaults/${vault.id}/items`)).body.entries).toHaveLength(2);
  });

  it("Infisical: meldet sich neu an, wenn das Token abgelaufen ist", async () => {
    let good = 0;
    const { send } = await setup((url, init) => {
      if (url.host !== "eu.infisical.com") return undefined;
      if (url.pathname.endsWith("/universal-auth/login")) return { body: { accessToken: `a${++good}`, expiresIn: 3600 } };
      if (new Headers(init.headers).get("authorization") !== `Bearer a${good}`) return { status: 401 };
      if (url.pathname === "/api/v4/secrets") return { body: { secrets: [{ secretKey: "API_KEY", secretPath: "/" }] } };
      return { body: { secret: { secretValue: "v" } } };
    });
    const { body: vault } = await send("/vaults", "POST", { kind: "infisical", label: "Infisical", url: "https://eu.infisical.com", clientId: "c", clientSecret: "s", project: "p", environment: "prod" });
    good = 5;
    expect((await send(`/vaults/${vault.id}/items`)).body.entries).toMatchObject([{ name: "API_KEY" }]);
    expect(good).toBe(6);
  });
});

it("Adressen: https, außer im eigenen Netz; aus Einträgen nur, was ein Ziel ist", () => {
  expect(vaultURL("vault.example.com/#/login")).toBe("https://vault.example.com");
  expect(vaultURL("https://example.com/vault/")).toBe("https://example.com/vault");
  for (const near of ["http://127.0.0.1:8080", "http://vaultwarden", "http://192.168.1.5", "http://100.100.1.1", "http://box.tail1.ts.net", "http://[::1]:80"]) expect(vaultURL(near)).toMatch(/^http:/);
  for (const bad of ["http://example.com", "http://172.32.0.1", "http://1000.example", "ftp://x", "https://a:b@example.com", ""]) expect(() => vaultURL(bad)).toThrow();
  expect(placesOf(["https://a.example.com:8443/x", "http://b.example.com:81", "c.example.com", "sftp://d.example.com", "androidapp://x", "nothing", "", null])).toEqual([
    { via: "https", host: "a.example.com", port: 8443 }, { via: "https", host: "b.example.com" }, { via: "https", host: "c.example.com" }, { via: "ssh", host: "d.example.com" },
  ]);
});
