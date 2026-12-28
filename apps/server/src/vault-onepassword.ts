// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// 1Password auf zwei Wegen: mit dem Token eines Service Accounts über das offizielle SDK (@1password/sdk, MIT,
// https://github.com/1Password/onepassword-sdk-js) oder über einen eigenen Connect-Server mit dessen REST-Schnittstelle.
// Das SDK bringt 15 MB WebAssembly mit und belegt rund 45 MB Speicher; geladen wird es erst, wenn jemand es benutzt.
// Service Accounts haben Tagesgrenzen (1Password Families: 1000 Anfragen), darum hier nichts auf Vorrat.
import type { Client } from "@1password/sdk";
import { SecretError } from "./secrets-net.js";
import { ask, dict, GONE, list, placesOf, str, unexpected, useful, vaultURL, VaultSignInError, type Entry, type EntryField, type Vault, type VaultNet } from "./vault-net.js";

export interface OnePasswordGrant { token: string; /** Connect-Server; ohne Adresse ein Service Account. */ url?: string }
export interface OnePasswordInput { url?: string | undefined; token?: string | undefined }

export function connectOnePassword(i: OnePasswordInput, connect: boolean): { grant: OnePasswordGrant; url?: string } {
  const token = i.token?.trim() ?? "";
  if (!token) throw new SecretError("Enter the token.", 400, "token");
  if (connect) {
    if (token.startsWith("ops_")) throw new SecretError("This is the token of a service account. Choose 1Password instead of 1Password Connect.", 400, "token");
    const url = vaultURL(i.url);
    return { grant: { token, url }, url };
  }
  if (!token.startsWith("ops_")) throw new SecretError("The token of a service account starts with ops_.", 400, "token");
  return { grant: { token } };
}

const idOf = (vault: string, item: string) => `${vault}/${item}`;
const parts = (id: string): [string, string] => {
  const m = /^([a-z0-9]{1,64})\/([a-z0-9]{1,64})$/i.exec(id);
  if (!m) throw new SecretError(GONE, 404);
  return [m[1]!, m[2]!];
};
/** Benutzername: das eingebaute Feld, sonst eines, das so heißt (Server- und Datenbankeinträge). */
const isUser = (id: string, label: string) => id === "username" || /^(?:username|user)$/i.test(label);
/** In diesen Arten liegen keine Zugänge. */
const NOT_SECRET = /^(?:credit.?card|identity|document|bank.?account|passport|driver.?license|reward.?program|membership|outdoor.?license|social.?security.?number|email.?account|medical.?record)$/i;

export const openOnePassword = (g: OnePasswordGrant, sdk?: () => Promise<Client>): Vault => (g.url ? viaConnect(g.url, g.token) : viaSDK(sdk ?? (() => start(g.token))));

async function start(token: string): Promise<Client> {
  let lib: typeof import("@1password/sdk");
  try { lib = await import("@1password/sdk"); }
  catch { throw new SecretError("This Based server came without the 1Password part. Use a 1Password Connect server instead.", 501); }
  return lib.createClient({ auth: token, integrationName: "Based", integrationVersion: "v1.0.0" });
}

function viaSDK(open: () => Promise<Client>): Vault {
  let client: Promise<Client> | undefined;
  const run = async <T>(net: VaultNet, job: (c: Client) => Promise<T>): Promise<T> => {
    try {
      net.signal?.throwIfAborted();
      return await Promise.race([job(await (client ??= open())), new Promise<never>((_, no) => { AbortSignal.any([AbortSignal.timeout(30_000), ...(net.signal ? [net.signal] : [])]).addEventListener("abort", () => no(new SecretError("1Password did not answer in time.", 504)), { once: true }); })]);
    } catch (e) {
      client = undefined;
      if (e instanceof SecretError) throw e;
      const said = e instanceof Error ? `${e.constructor.name} ${e.message}` : "";
      if (/ratelimit|rate limit|too many requests/i.test(said)) throw new SecretError("1Password’s request limit for this account is used up. Try again later.", 429);
      if (/service account|unauthori[sz]ed|authexpired|authenticat/i.test(said)) throw new VaultSignInError(undefined, "token");
      if (/not ?found|no item|isn't in|couldn't find/i.test(said)) throw new SecretError(GONE, 404);
      throw new SecretError("1Password could not be reached from your Based server.", 502);
    }
  };
  return {
    list: (net) => run(net, async (c) => {
      const entries: Entry[] = [];
      for (const v of await c.vaults.list()) for (const i of await c.items.list(v.id)) {
        if (!NOT_SECRET.test(i.category)) entries.push({ id: idOf(v.id, i.id), name: i.title, places: placesOf(i.websites.map((w) => w.url)), where: v.title });
      }
      return entries;
    }),
    read: (id, net) => run(net, async (c) => {
      const item = await c.items.get(...parts(id)), user = item.fields.find((f) => isUser(f.id, f.title) && f.value)?.value;
      return { name: item.title, ...(user ? { user } : {}), places: placesOf([...item.websites.map((w) => w.url), ...item.fields.filter((f) => (f.fieldType as string) === "Url" || /^(?:url|host|hostname|server)$/i.test(f.title)).map((f) => f.value)]),
        fields: useful([...item.fields.filter((f) => !isUser(f.id, f.title) && ["Text", "Concealed", "SshKey"].includes(f.fieldType)).map((f): EntryField => ({ id: f.id, label: f.title || f.id, value: f.value, hidden: (f.fieldType as string) !== "Text" })),
          { id: "notes", label: "Note", value: item.notes, hidden: /secure.?note/i.test(item.category) }]) };
    }),
  };
}

function viaConnect(base: string, token: string): Vault {
  const get = async (net: VaultNet, path: string): Promise<unknown> => {
    const url = `${base}/v1${path}`, r = await ask(net, url, { headers: { Authorization: `Bearer ${token}` } });
    if (r.status === 401 || r.status === 403) throw new VaultSignInError(undefined, "token");
    if (r.status === 404 && path.includes("/items/")) throw new SecretError(GONE, 404);
    if (r.status !== 200) throw unexpected(url, r.status);
    return r.body;
  };
  const sites = (item: Record<string, unknown>) => list(item.urls).map((u) => dict(u).href);
  return {
    async list(net) {
      const vaults = await get(net, "/vaults"), entries: Entry[] = [];
      if (!Array.isArray(vaults)) throw new SecretError("There is no 1Password Connect server at this address.", 502, "url");
      for (const v of vaults.map(dict)) for (const i of list(await get(net, `/vaults/${encodeURIComponent(str(v.id))}/items`)).map(dict)) {
        if (!NOT_SECRET.test(str(i.category)) && str(i.state) !== "ARCHIVED") entries.push({ id: idOf(str(v.id), str(i.id)), name: str(i.title), places: placesOf(sites(i)), where: str(v.name) });
      }
      return entries;
    },
    async read(id, net) {
      const [vault, entry] = parts(id), item = dict(await get(net, `/vaults/${vault}/items/${entry}`));
      const all = list(item.fields).map(dict), label = (f: Record<string, unknown>) => str(f.label) || str(f.id);
      const user = str(all.find((f) => (f.purpose === "USERNAME" || isUser(str(f.id), label(f))) && str(f.value))?.value);
      return { name: str(item.title), ...(user ? { user } : {}), places: placesOf([...sites(item), ...all.filter((f) => f.type === "URL" || /^(?:url|host|hostname|server)$/i.test(label(f))).map((f) => f.value)]),
        fields: useful(all.filter((f) => f.purpose !== "USERNAME" && !isUser(str(f.id), label(f)) && ["STRING", "CONCEALED", "SSHKEY"].includes(str(f.type))).map((f) => ({ id: str(f.id), label: f.purpose === "NOTES" ? "Note" : label(f), value: str(f.value), hidden: f.type !== "STRING" || f.purpose === "NOTES" && /secure.?note/i.test(str(item.category)) }))) };
    },
  };
}
