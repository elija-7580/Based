// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tresore gegen echte Programme. Läuft nur von Hand, weil es Container braucht:
//   Vaultwarden mit TLS (die offizielle CLI verlangt https) und ohne enge Grenze für Anmeldungen:
//     docker run -d -p 127.0.0.1:8481:80 -v <ordner>:/data -e ROCKET_TLS='{certs="/data/cert.pem",key="/data/key.pem"}' -e LOGIN_RATELIMIT_MAX_BURST=1000 vaultwarden/server
//   OpenBao: docker run -d -p 127.0.0.1:8482:8200 -e BAO_DEV_ROOT_TOKEN_ID=root-token openbao/openbao
//   Infisical: mit Postgres und Redis starten, dann `POST /api/v1/admin/bootstrap`; das Token daraus ist REAL_INFISICAL_TOKEN.
//   REAL_VAULTWARDEN=https://localhost:8481 REAL_BW=<pfad zu bw aus @bitwarden/cli> REAL_OPENBAO=http://127.0.0.1:8482 REAL_INFISICAL=http://localhost:8483 REAL_INFISICAL_TOKEN=… \
//   NODE_EXTRA_CA_CERTS=<ordner>/cert.pem pnpm --filter @based/server exec vitest run test/vaults-real.test.ts
// Die Einträge legt die offizielle CLI von Bitwarden an; so prüft sich Based nicht selbst.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ssh from "ssh2";
import { describe, expect, it } from "vitest";
import { SharedAccounts } from "../src/shared-accounts.js";
import { account, sealed, type Kdf } from "./bitwarden-account.js";

const { REAL_VAULTWARDEN, REAL_BW, REAL_OPENBAO, REAL_INFISICAL, REAL_INFISICAL_TOKEN } = process.env;

describe.skipIf(!REAL_VAULTWARDEN || !REAL_BW)("the real Vaultwarden, filled by the official CLI", () => {
  const send = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(REAL_VAULTWARDEN + path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
    const text = await r.text();
    try { return JSON.parse(text) as unknown; } catch { return text; }
  };
  it.each<[string, Kdf]>([["PBKDF2", { kdf: 0, kdfIterations: 600_000 }], ["Argon2id", { kdf: 1, kdfIterations: 3, kdfMemory: 64, kdfParallelism: 4 }]])("opens an account with %s", async (_name, kdf) => {
    const dir = mkdtempSync(join(tmpdir(), "based-bw-")), email = `a${randomUUID()}@example.com`, password = "a long master password ü", me = await account(email, password, kdf);
    const bw = (args: string[], session?: string) => execFileSync(REAL_BW!, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: dir, BITWARDENCLI_APPDATA_DIR: dir, NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS, BW_NOINTERACTION: "true", PW: password, ...(session ? { BW_SESSION: session } : {}) } }).trim();
    try {
      const emailVerificationToken = await send("/identity/accounts/register/send-verification-email", { email, name: "Test" });
      await send("/identity/accounts/register/finish", { email, emailVerificationToken, masterPasswordHash: me.hash, userSymmetricKey: me.key, ...kdf, userAsymmetricKeys: { publicKey: me.publicKey, encryptedPrivateKey: me.privateKey } });
      bw(["config", "server", REAL_VAULTWARDEN!]);
      const session = bw(["login", email, "--passwordenv", "PW", "--raw"]);
      const form = await fetch(`${REAL_VAULTWARDEN}/identity/connect/token`, { method: "POST", headers: { "Bitwarden-Client-Version": "2026.12.0" }, body: new URLSearchParams({ grant_type: "password", username: email, password: me.hash, scope: "api offline_access", client_id: "web", deviceType: "9", deviceIdentifier: randomUUID(), deviceName: "test" }) });
      const token = ((await form.json()) as { access_token: string }).access_token;
      const org = randomBytes(64), made = (await send("/api/organizations", { name: "Team", billingEmail: email, key: me.share(org), keys: { publicKey: me.publicKey, encryptedPrivateKey: me.privateKey }, collectionName: sealed("Servers", org), planType: 0 }, token)) as { id: string };
      const collection = ((await (await fetch(`${REAL_VAULTWARDEN}/api/organizations/${made.id}/collections`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { data: { id: string }[] }).data[0]!.id;
      bw(["sync", "-f"], session);
      const create = (item: object, args: string[] = []) => (JSON.parse(bw(["create", "item", Buffer.from(JSON.stringify(item)).toString("base64"), ...args], session)) as { id: string }).id;
      const none = { organizationId: null, collectionIds: null, folderId: null, notes: null, favorite: false, fields: [], login: null, secureNote: null, card: null, identity: null, sshKey: null, reprompt: 0 };
      const web = create({ ...none, type: 1, name: "Web shop 🛒", login: { uris: [{ match: null, uri: "https://api.shop.example:8443/login" }], username: "admin", password: "hunter-2-ünï", totp: null }, fields: [{ name: "Token", value: "tok-123", type: 1 }, { name: "Region", value: "eu", type: 0 }] });
      const key = ssh.utils.generateKeyPairSync("ed25519");
      const shell = create({ ...none, type: 5, name: "Server key", sshKey: { privateKey: key.private, publicKey: key.public, keyFingerprint: "SHA256:x" } });
      const team = create({ ...none, organizationId: made.id, collectionIds: [collection], type: 1, name: "Shared login", login: { uris: [], username: "team", password: "team-pass", totp: null } }, ["--organizationid", made.id]);
      const locked = create({ ...none, reprompt: 1, type: 1, name: "Ask again", login: { uris: [], username: "x", password: "y", totp: null } });
      const { apiKey } = (await send("/api/accounts/api-key", { masterPasswordHash: me.hash }, token)) as { apiKey: string };
      const { sub } = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { sub: string };

      const { vaults } = new SharedAccounts({ file: join(dir, "c.json"), keyFile: join(dir, "c.key") });
      const grant = { kind: "bitwarden" as const, label: "Mine", url: REAL_VAULTWARDEN, clientId: `user.${sub}`, clientSecret: apiKey };
      await expect(vaults.connect({ ...grant, password: "wrong" }, undefined)).rejects.toThrow("The master password is not right.");
      await expect(vaults.connect({ ...grant, clientSecret: "wrong", password }, undefined)).rejects.toThrow("did not accept this client_id");
      const vault = await vaults.connect({ ...grant, password }, undefined);
      expect(vault).toMatchObject({ account: email, url: REAL_VAULTWARDEN });
      const { entries } = await vaults.entries(vault.id);
      expect(entries).toEqual([
        { id: shell, name: "Server key", places: [] },
        { id: team, name: "Shared login", user: "team", places: [], where: "Team" },
        { id: web, name: "Web shop 🛒", user: "admin", places: [{ via: "https", host: "api.shop.example", port: 8443 }] },
      ]);
      expect((await vaults.fields(vault.id, web)).fields).toEqual([{ id: "password", label: "Password" }, { id: "field:1:Token", label: "Token" }]);
      expect((await vaults.fields(vault.id, shell)).fields).toEqual([{ id: "sshKey", label: "SSH key", key: true }]);
      expect((await vaults.value({ vault: vault.id, item: web, field: "password" })).value).toBe("hunter-2-ünï");
      expect((await vaults.value({ vault: vault.id, item: shell, field: "sshKey" })).value.trim()).toBe(key.private.trim());
      expect((await vaults.value({ vault: vault.id, item: team, field: "password" })).value).toBe("team-pass");
      await expect(vaults.fields(vault.id, locked)).rejects.toThrow("no longer in the vault");
      // Im Tresor geändert: gilt beim nächsten Mal. Gelöscht: ist weg.
      const now = JSON.parse(bw(["get", "item", web], session)) as { login: { password: string } };
      now.login.password = "changed";
      bw(["edit", "item", web, Buffer.from(JSON.stringify(now)).toString("base64")], session);
      expect((await vaults.value({ vault: vault.id, item: web, field: "password" })).value).toBe("changed");
      bw(["delete", "item", web], session);
      await expect(vaults.value({ vault: vault.id, item: web, field: "password" })).rejects.toThrow("no longer in the vault");
    } finally { rmSync(dir, { recursive: true }); }
  }, 120_000);
});

describe.skipIf(!REAL_OPENBAO)("the real OpenBao", () => {
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${REAL_OPENBAO}/v1${path}`, { method, headers: { "X-Vault-Token": "root-token", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
    return (await r.json().catch(() => ({}))) as { data?: Record<string, string>; auth?: { client_token: string } };
  };
  it("reads KV version 1 and 2 with a token and with AppRole", async () => {
    const id = randomUUID().slice(0, 8), one = `one-${id}`, two = `two-${id}`;
    await api("POST", `/sys/mounts/${one}`, { type: "kv", options: { version: "1" } });
    await api("POST", `/sys/mounts/${two}`, { type: "kv", options: { version: "2" } });
    await api("POST", `/${one}/servers/web`, { password: "p-one", username: "deploy", host: "web.example.com" });
    await expect.poll(() => api("POST", `/${two}/data/servers/eu west/web`, { data: { token: "p-two", url: "https://api.example.com" } }).then(() => true, () => false)).toBe(true);
    await api("POST", `/${two}/data/private/x`, { data: { token: "hidden" } });
    await api("PUT", `/sys/policies/acl/based-${id}`, { policy: `path "${two}/metadata/servers/*" { capabilities = ["list","read"] }\npath "${two}/data/servers/*" { capabilities = ["read"] }` });
    await api("POST", `/sys/auth/approle`, { type: "approle" }).catch(() => undefined);
    await api("POST", `/auth/approle/role/based-${id}`, { token_policies: `based-${id}`, token_ttl: "1h" });
    const roleId = (await api("GET", `/auth/approle/role/based-${id}/role-id`)).data!.role_id!, secretId = (await api("POST", `/auth/approle/role/based-${id}/secret-id`)).data!.secret_id!;
    const { vaults } = new SharedAccounts({}), base = { kind: "kv" as const, label: "Bao", url: REAL_OPENBAO };

    const first = await vaults.connect({ ...base, token: "root-token", mount: one }, undefined);
    expect((await vaults.entries(first.id)).entries).toEqual([{ id: "servers/web", name: "web", places: [], where: "servers" }]);
    expect(await vaults.fields(first.id, "servers/web")).toEqual({ user: "deploy", places: [{ via: "https", host: "web.example.com" }], fields: [{ id: "password", label: "password" }] });

    const second = await vaults.connect({ ...base, roleId, secretId, mount: two, path: "servers" }, undefined);
    expect((await vaults.entries(second.id)).entries).toEqual([{ id: "servers/eu west/web", name: "web", places: [], where: "servers/eu west" }]);
    expect((await vaults.value({ vault: second.id, item: "servers/eu west/web", field: "token" })).value).toBe("p-two");
    await expect(vaults.fields(second.id, "private/x")).rejects.toThrow("no longer in the vault");

    await expect(vaults.connect({ ...base, token: "wrong", mount: one }, undefined)).rejects.toThrow("can't open");
    await expect(vaults.connect({ ...base, roleId, secretId, mount: two }, undefined)).rejects.toThrow("may not list");
    await expect(vaults.connect({ ...base, token: "root-token", mount: "cubbyhole" }, undefined)).rejects.toThrow("not a KV");
  });
});

describe.skipIf(!REAL_INFISICAL || !REAL_INFISICAL_TOKEN)("the real Infisical", () => {
  it("reads secrets as a machine identity", async () => {
    const api = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${REAL_INFISICAL}/api${path}`, { method, headers: { Authorization: `Bearer ${REAL_INFISICAL_TOKEN}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten einer fremden Schnittstelle, im Test frei gelesen
      return (await r.json()) as Record<string, any>;
    };
    const { orgId } = JSON.parse(Buffer.from(REAL_INFISICAL_TOKEN!.split(".")[1]!, "base64url").toString()) as { orgId: string };
    const { project } = await api("POST", "/v1/projects", { projectName: `based-${randomUUID().slice(0, 8)}` }), at = { projectId: project.id as string, environment: "prod" };
    await api("POST", "/v2/folders", { ...at, name: "servers", path: "/" });
    await api("POST", "/v4/secrets/API_KEY", { ...at, secretPath: "/", secretValue: "root-value" });
    await api("POST", "/v4/secrets/WEB_TOKEN", { ...at, secretPath: "/servers", secretValue: "folder-value" });
    const { identity } = await api("POST", "/v1/identities", { name: "based", organizationId: orgId, role: "no-access" });
    const { identityUniversalAuth } = await api("POST", `/v1/auth/universal-auth/identities/${identity.id}`, {});
    const { clientSecret } = await api("POST", `/v1/auth/universal-auth/identities/${identity.id}/client-secrets`, {});
    const { vaults } = new SharedAccounts({}), base = { kind: "infisical" as const, label: "Infisical", url: REAL_INFISICAL, clientId: identityUniversalAuth.clientId as string, clientSecret, project: at.projectId, environment: "prod" };
    await expect(vaults.connect(base, undefined)).rejects.toThrow("may not read this project");
    await api("POST", `/v1/projects/${project.id}/memberships/identities/${identity.id}`, { role: "viewer" });
    await expect(vaults.connect({ ...base, clientSecret: "wrong" }, undefined)).rejects.toThrow("did not accept");
    await expect(vaults.connect({ ...base, environment: "nowhere" }, undefined)).rejects.toThrow("no such project, environment or folder");

    const all = await vaults.connect(base, undefined), { entries } = await vaults.entries(all.id);
    expect(entries.map((e) => [e.name, e.where])).toEqual([["API_KEY", undefined], ["WEB_TOKEN", "/servers"]]);
    expect(await vaults.fields(all.id, entries[1]!.id)).toEqual({ places: [], fields: [{ id: "value", label: "Value" }] });
    expect((await vaults.value({ vault: all.id, item: entries[1]!.id, field: "value" })).value).toBe("folder-value");
    const some = await vaults.connect({ ...base, path: "/servers/" }, undefined);
    expect((await vaults.entries(some.id)).entries.map((e) => e.name)).toEqual(["WEB_TOKEN"]);
    await expect(vaults.fields(some.id, entries[0]!.id)).rejects.toThrow("no longer in the vault");
  });
});
