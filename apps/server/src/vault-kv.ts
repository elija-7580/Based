// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tresore für Programme, beide mit einer offenen REST-Schnittstelle:
//  - HashiCorp Vault und OpenBao: Ablage „KV“, Fassung 1 und 2. Anmeldung mit Token oder AppRole. Ein Eintrag ist ein
//    Pfad, ein Feld ein Schlüssel darin.
//  - Infisical: Projekt und Umgebung, Anmeldung als Maschine (Universal Auth). Ein Eintrag ist ein Geheimnis.
import { SecretError } from "./secrets-net.js";
import { ask, dict, GONE, guess, list, str, unexpected, useful, vaultURL, VaultSignInError, type Dict, type Entry, type Vault, type VaultNet } from "./vault-net.js";

const MAX_ENTRIES = 2000, MAX_FOLDERS = 200;
const need = (v: string | undefined, field: string, message: string) => { const t = v?.trim(); if (!t) throw new SecretError(message, 400, field); return t; };
const trimmed = (v: string | undefined) => (v ?? "").trim().replace(/^\/+|\/+$/g, "");

// MARK: HashiCorp Vault und OpenBao

export interface KVGrant { url: string; mount: string; version: 1 | 2; /** Nur unterhalb davon suchen. */ path?: string; namespace?: string; token?: string; role?: { id: string; secret: string } }
export interface KVInput { url?: string | undefined; token?: string | undefined; roleId?: string | undefined; secretId?: string | undefined; mount?: string | undefined; path?: string | undefined; namespace?: string | undefined }

const segments = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export async function connectKV(i: KVInput, net: VaultNet): Promise<{ grant: KVGrant; url: string }> {
  const url = vaultURL(i.url), mount = trimmed(i.mount) || "secret", path = trimmed(i.path), namespace = trimmed(i.namespace);
  const base = { url, mount, version: 2 as const, ...(path ? { path } : {}), ...(namespace ? { namespace } : {}) };
  const grant: KVGrant = i.roleId?.trim() || i.secretId?.trim()
    ? { ...base, role: { id: need(i.roleId, "roleId", "Enter the role ID."), secret: need(i.secretId, "secretId", "Enter the secret ID.") } }
    : { ...base, token: need(i.token, "token", "Enter a token, or a role ID and secret ID.") };
  const r = await kv(grant).get(net, `/sys/internal/ui/mounts/${segments(mount)}`);
  // 403 heißt hier auch: diese Ablage gibt es nicht. Ob die Anmeldung gilt, zeigt danach das Auflisten.
  if (r.status === 403 || r.status === 404 || r.status === 400) throw new SecretError(`This sign-in can't open “${mount}”. Check the name of the secrets engine and the policy.`, 403, "mount");
  if (r.status !== 200) throw unexpected(url, r.status);
  const data = dict(dict(r.body).data);
  if (str(data.type) !== "kv" && str(data.type) !== "generic") throw new SecretError(`“${mount}” is not a KV secrets engine.`, 400, "mount");
  return { grant: { ...grant, version: str(dict(data.options).version) === "2" ? 2 : 1 }, url };
}

function kv(g: KVGrant) {
  const space: Record<string, string> = g.namespace ? { "X-Vault-Namespace": g.namespace } : {};
  let token = g.token ?? "", until = g.role ? 0 : Infinity, renewed = 0;
  const signIn = async (net: VaultNet) => {
    if (!g.role) return;
    const url = `${g.url}/v1/auth/approle/login`, r = await ask(net, url, { headers: space, json: { role_id: g.role.id, secret_id: g.role.secret } });
    if (r.status === 400 || r.status === 401 || r.status === 403) throw new VaultSignInError(undefined, "secretId");
    const auth = dict(dict(r.body).auth);
    if (r.status !== 200 || !str(auth.client_token)) throw unexpected(url, r.status);
    token = str(auth.client_token);
    until = Date.now() + Math.max(30, Number(auth.lease_duration) || 3600) * 800;
  };
  /** Ein fester Token läuft ab, wenn ihn niemand verlängert: höchstens einmal in der Stunde, wenn er benutzt wird. */
  const renew = (net: VaultNet) => {
    if (g.role || Date.now() - renewed < 3_600_000) return;
    renewed = Date.now();
    void ask({ fetch: net.fetch }, `${g.url}/v1/auth/token/renew-self`, { headers: { ...space, "X-Vault-Token": token }, json: {} }).catch(() => undefined);
  };
  const get = async (net: VaultNet, path: string, again = true): Promise<{ status: number; body: unknown }> => {
    if (until < Date.now()) await signIn(net);
    const r = await ask(net, `${g.url}/v1${path}`, { headers: { ...space, "X-Vault-Token": token } });
    if (r.status === 403 && g.role && again) { until = 0; return get(net, path, false); }
    if (r.status === 200) renew(net);
    return r;
  };
  return { get };
}

export function openKV(g: KVGrant): Vault {
  const { get } = kv(g), mount = segments(g.mount);
  return {
    async list(net) {
      const entries: Entry[] = [], open = [g.path ? `${g.path}/` : ""];
      let asked = 0, found = false;
      for (let folder = open.shift(); folder !== undefined && asked < MAX_FOLDERS && entries.length < MAX_ENTRIES; folder = open.shift()) {
        asked++;
        const at = segments(folder), r = await get(net, `/${mount}${g.version === 2 ? "/metadata" : ""}/${at}?list=true`);
        // 404: hier liegt nichts. 403 in einem Unterordner: nur dieser bleibt zu.
        if (r.status === 404) { found = true; continue; }
        if (r.status === 403) { if (asked === 1) throw new VaultSignInError("This sign-in may not list entries here. Its policy needs “list” and “read”.", "path"); continue; }
        if (r.status !== 200) throw unexpected(g.url, r.status);
        found = true;
        for (const k of list(dict(dict(r.body).data).keys).map(str)) {
          if (k.endsWith("/")) open.push(folder + k);
          else if (k) entries.push({ id: folder + k, name: k, places: [], ...(folder ? { where: folder.slice(0, -1) } : {}) });
        }
      }
      if (!found) throw unexpected(g.url, 502);
      return entries;
    },
    async read(id, net) {
      if (g.path && !id.startsWith(`${g.path}/`) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(id)) throw new SecretError(GONE, 404);
      const r = await get(net, `/${mount}${g.version === 2 ? "/data" : ""}/${segments(id)}`);
      if (r.status === 404) throw new SecretError(GONE, 404);
      if (r.status === 403) throw new VaultSignInError();
      if (r.status !== 200) throw unexpected(g.url, r.status);
      const outer = dict(dict(r.body).data), data = g.version === 2 ? dict(outer.data) : outer;
      const texts = Object.fromEntries(Object.entries(data).filter((e): e is [string, string] => typeof e[1] === "string")), known = guess(texts);
      // Hier ist alles ein Geheimnis; Name und Adresse werden trotzdem nicht als Zugang angeboten.
      return { name: id.slice(id.lastIndexOf("/") + 1), ...known, fields: useful(Object.entries(texts).map(([k, value]) => ({ id: k, label: k, value, hidden: value !== known.user && !/^(?:url|uri|host|hostname|server|website|endpoint|base_url)$/i.test(k) }))) };
    },
  };
}

// MARK: Infisical

export interface InfisicalGrant { url: string; clientId: string; clientSecret: string; project: string; environment: string; path: string }
export interface InfisicalInput { url?: string | undefined; clientId?: string | undefined; clientSecret?: string | undefined; project?: string | undefined; environment?: string | undefined; path?: string | undefined }

export function connectInfisical(i: InfisicalInput): { grant: InfisicalGrant; url: string } {
  const url = vaultURL(i.url, "https://app.infisical.com");
  return { url, grant: { url, clientId: need(i.clientId, "clientId", "Enter the client ID."), clientSecret: need(i.clientSecret, "clientSecret", "Enter the client secret."),
    project: need(i.project, "project", "Enter the project ID."), environment: need(i.environment, "environment", "Enter the environment, for example prod."), path: `/${trimmed(i.path)}` } };
}

export function openInfisical(g: InfisicalGrant): Vault {
  let token = "", until = 0;
  const get = async (net: VaultNet, path: string, more: Record<string, string>, again = true): Promise<Dict> => {
    if (until < Date.now()) {
      const url = `${g.url}/api/v1/auth/universal-auth/login`, r = await ask(net, url, { json: { clientId: g.clientId, clientSecret: g.clientSecret } }), body = dict(r.body);
      if (r.status === 400 || r.status === 401 || r.status === 403) throw new VaultSignInError(undefined, "clientSecret");
      if (r.status !== 200 || !str(body.accessToken)) throw unexpected(url, r.status);
      token = str(body.accessToken);
      until = Date.now() + Math.max(60, Number(body.expiresIn) || 3600) * 1000 - 30_000;
    }
    const url = `${g.url}/api/v4/secrets${path}?${new URLSearchParams({ projectId: g.project, environment: g.environment, ...more }).toString()}`;
    const r = await ask(net, url, { headers: { Authorization: `Bearer ${token}` } });
    if (r.status === 401 && again) { until = 0; return get(net, path, more, false); }
    if (r.status === 401) throw new VaultSignInError();
    if (r.status === 403) throw new SecretError("This machine identity may not read this project and environment.", 403, "project");
    if (r.status === 404) throw path ? new SecretError(GONE, 404) : new SecretError("Infisical has no such project, environment or folder. A server of your own must be up to date.", 404, "environment");
    if (r.status !== 200) throw unexpected(url, r.status);
    return dict(r.body);
  };
  return {
    async list(net) {
      const r = await get(net, "", { secretPath: g.path, recursive: "true", viewSecretValue: "false" });
      return list(r.secrets).map(dict).filter((s) => str(s.secretKey)).slice(0, MAX_ENTRIES).map((s) => {
        const at = str(s.secretPath) || g.path;
        return { id: JSON.stringify([at, str(s.secretKey)]), name: str(s.secretKey), places: [], ...(at !== "/" ? { where: at } : {}) };
      });
    },
    async read(id, net) {
      let at: string, name: string;
      try { [at, name] = JSON.parse(id) as [string, string]; } catch { throw new SecretError(GONE, 404); }
      if (typeof at !== "string" || typeof name !== "string" || g.path !== "/" && at !== g.path && !at.startsWith(`${g.path}/`)) throw new SecretError(GONE, 404);
      const secret = dict((await get(net, `/${encodeURIComponent(name)}`, { secretPath: at })).secret);
      return { name, places: [], fields: useful([{ id: "value", label: "Value", value: str(secret.secretValue), hidden: true }]) };
    },
  };
}
