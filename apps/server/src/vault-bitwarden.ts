// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bitwarden und Vaultwarden. Beide verschlüsseln auf dem Gerät: der Server dort kennt nur Geheimtext. Der eigene Client
// ist klein, weil die offizielle CLI über 30 MB hat, den ganzen Tresor auf die Platte legt und einen offenen Schlüssel
// in der Umgebung braucht. Verfahren: https://bitwarden.com/help/bitwarden-security-white-paper/.
//
// Angemeldet wird mit dem persönlichen API-Schlüssel (`user.…`). Das Master-Passwort braucht es einmal beim Verbinden,
// um den Schlüssel des Kontos auszupacken; gespeichert wird nur dieser, das Passwort nie, und es verlässt Based nicht.
//
// Zwei Fassungen: bisher jedes Feld einzeln mit AES-CBC und HMAC, neuere Konten (2026) mit COSE und Einträge am Stück
// (vault-cose.ts). Beides kann in einem Tresor nebeneinander liegen.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- apps/cli liest diese Datei mit und kennt die Typen sonst nicht
/// <reference path="./hash-wasm.d.ts" />
import { constants, createDecipheriv, createHash, createHmac, createPrivateKey, pbkdf2, privateDecrypt, randomUUID, timingSafeEqual, type KeyObject } from "node:crypto";
import { promisify } from "node:util";
import { openCose, openEnvelope, paddedCoseKey, coseKey, type CoseKey } from "./vault-cose.js";
import { SecretError } from "./secrets-net.js";
import { ask, dict, GONE, list, placesOf, str, unexpected, useful, vaultURL, VaultSignInError, type Dict, type Entry, type EntryField, type OpenEntry, type Vault, type VaultNet } from "./vault-net.js";

export interface BitwardenGrant { server: string; clientId: string; clientSecret: string; /** Kennung dieses „Geräts“, damit Bitwarden nicht jedes Mal eine neue Anmeldung meldet. */ device: string; /** Schlüssel des Kontos, base64. */ key: string }
export interface BitwardenInput { url?: string | undefined; clientId?: string | undefined; clientSecret?: string | undefined; password?: string | undefined }

const TOO_NEW = "This account uses an encryption that Based does not support yet.";
/** Die Server verlangen eine Version, die die Verschlüsselung des Kontos kennt (ab 2026.10.1), sonst fehlen auch SSH-Schlüssel. */
const CLIENT = { "Bitwarden-Client-Version": "2026.12.0", "Device-Type": "21" };

/** Ältere Server schreiben `Key`, neuere `key`. */
function small(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(small);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.charAt(0).toLowerCase() + k.slice(1), small(x)]));
}

/** 64 Byte: die bisherige Fassung; länger: ein Schlüssel für COSE. */
type Key = Buffer | CoseKey;
export function keyOf(raw: Buffer): Key {
  if (raw.length === 64) return raw;
  try { return paddedCoseKey(raw); } catch { throw new SecretError(TOO_NEW, 501); }
}
const changed = () => new VaultSignInError("The vault’s encryption key changed. Connect it again in Settings, Connections, Passwords and keys.");

/** „2.iv|daten|prüfsumme“ oder „7.cose“. Anderes nimmt Based nicht an, vor allem nichts ohne Prüfsumme. */
function decrypt(text: string, key: Key): { data: Buffer; isKey: boolean } {
  if (text.startsWith("7.")) {
    if (Buffer.isBuffer(key)) throw new SecretError(TOO_NEW, 501);
    try { return openCose(Buffer.from(text.slice(2), "base64"), key); }
    catch (e) { throw e instanceof Error && e.message === "cose: another key" ? changed() : new SecretError(TOO_NEW, 501); }
  }
  const m = /^2\.([^|]+)\|([^|]+)\|([^|]+)$/.exec(text);
  if (!m || !Buffer.isBuffer(key)) throw new SecretError(TOO_NEW, 501);
  const [iv, data, mac] = m.slice(1).map((p) => Buffer.from(p, "base64")) as [Buffer, Buffer, Buffer];
  const own = createHmac("sha256", key.subarray(32)).update(iv).update(data).digest();
  if (mac.length !== own.length || !timingSafeEqual(mac, own)) throw changed();
  const d = createDecipheriv("aes-256-cbc", key.subarray(0, 32), iv);
  return { data: Buffer.concat([d.update(data), d.final()]), isKey: false };
}
export const unseal = (text: string, key: Key): Buffer => decrypt(text, key).data;
/** Ein Schlüssel, mit einem anderen eingepackt. */
function unsealKey(text: string, key: Key): Key {
  const { data, isKey } = decrypt(text, key);
  return isKey ? coseKey(data) : keyOf(data);
}
/** Schlüssel einer Organisation: mit RSA für dieses Konto eingepackt. */
function unwrap(text: string, key: KeyObject): Buffer {
  const m = /^([3456])\.([^|]+)/.exec(text);
  if (!m) throw new SecretError(TOO_NEW, 501);
  return privateDecrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: m[1] === "3" || m[1] === "5" ? "sha256" : "sha1" }, Buffer.from(m[2]!, "base64"));
}

interface Kdf { type: number; iterations: number; memory?: number | undefined; parallelism?: number | undefined }

/** Aus Master-Passwort und Kontoname der Schlüssel, der den Schlüssel des Kontos öffnet. */
export async function stretched(password: string, salt: string, kdf: Kdf): Promise<Buffer> {
  let master: Buffer;
  if (kdf.type === 0 && kdf.iterations >= 5000 && kdf.iterations <= 2_000_000) master = await promisify(pbkdf2)(password, salt, kdf.iterations, 32, "sha256");
  else if (kdf.type === 1 && kdf.iterations >= 1 && kdf.iterations <= 10 && (kdf.memory ?? 0) >= 8 && kdf.memory! <= 1024 && (kdf.parallelism ?? 0) >= 1 && kdf.parallelism! <= 16) {
    // hash-wasm (MIT, https://github.com/Daninet/hash-wasm): Node 22 kann kein Argon2. Nur diese eine Datei, 30 KB.
    const { default: { argon2id } } = await import("hash-wasm/dist/argon2.umd.min.js");
    master = Buffer.from(await argon2id({ password, salt: createHash("sha256").update(salt).digest(), iterations: kdf.iterations, memorySize: kdf.memory! * 1024, parallelism: kdf.parallelism!, hashLength: 32, outputType: "binary" }));
  } else throw new SecretError(TOO_NEW, 501);
  // HKDF ohne den ersten Schritt, so wie Bitwarden es macht: der Master-Schlüssel ist schon gleichverteilt.
  const part = (info: string) => createHmac("sha256", master).update(info).update(Buffer.from([1])).digest();
  return Buffer.concat([part("enc"), part("mac")]);
}

function hosts(server: string) {
  const cloud = /^https:\/\/(?:vault\.|www\.)?bitwarden\.(com|eu)$/.exec(server)?.[1];
  return cloud ? { identity: `https://identity.bitwarden.${cloud}`, api: `https://api.bitwarden.${cloud}` } : { identity: `${server}/identity`, api: `${server}/api` };
}

interface Token { access: string; until: number; body: Dict }
async function signIn(g: Omit<BitwardenGrant, "key">, net: VaultNet): Promise<Token> {
  const url = `${hosts(g.server).identity}/connect/token`;
  const r = await ask(net, url, { headers: CLIENT, form: { grant_type: "client_credentials", scope: "api", client_id: g.clientId, client_secret: g.clientSecret, deviceType: "21", deviceIdentifier: g.device, deviceName: "Based" } });
  const body = dict(small(r.body)), access = str(body.access_token);
  if (str(body.error) === "invalid_client_version") throw new SecretError(TOO_NEW, 501);
  if (r.status === 400 || r.status === 401) throw new VaultSignInError(undefined, "clientSecret");
  if (r.status !== 200) throw unexpected(url, r.status);
  if (!access) throw new SecretError("There is no Bitwarden or Vaultwarden at this address.", 502, "url");
  return { access, until: Date.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000 - 60_000, body };
}

export async function connectBitwarden(i: BitwardenInput, net: VaultNet): Promise<{ grant: BitwardenGrant; url: string; account: string }> {
  const server = vaultURL(i.url, "https://vault.bitwarden.com"), clientId = i.clientId?.trim() ?? "", clientSecret = i.clientSecret?.trim() ?? "";
  if (/^organization\./.test(clientId)) throw new SecretError("This is the API key of an organization. Use the one of an account: Settings, Security, Keys.", 400, "clientId");
  if (!/^user\.[0-9a-f-]{36}$/i.test(clientId)) throw new SecretError("Enter the client_id. It starts with user.", 400, "clientId");
  if (!clientSecret) throw new SecretError("Enter the client_secret.", 400, "clientSecret");
  if (!i.password) throw new SecretError("Enter the master password.", 400, "password");
  const open = { server, clientId, clientSecret, device: randomUUID() };
  let token: Token;
  try { token = await signIn(open, net); }
  catch (e) { throw e instanceof VaultSignInError ? new SecretError("The vault did not accept this client_id and client_secret.", 401, "clientSecret") : e; }
  const { body } = token, unlock = dict(dict(body.userDecryptionOptions).masterPasswordUnlock), kdf = dict(unlock.kdf);
  const profile = await get(open, token, "/accounts/profile", net), account = str(profile.email);
  const sealed = str(unlock.masterKeyWrappedUserKey) || str(unlock.masterKeyEncryptedUserKey) || str(body.key) || str(profile.key);
  if (!sealed) throw new SecretError("This account has no master password, so Based can't open its vault.", 400, "password");
  const pick = (a: unknown, b: unknown) => { const n = Number(a ?? b); return Number.isFinite(n) ? n : undefined; };
  const key = await stretched(i.password, str(unlock.salt) || account.trim().toLowerCase(), { type: pick(kdf.kdfType, body.kdf) ?? 0, iterations: pick(kdf.iterations, body.kdfIterations) ?? 0, memory: pick(kdf.memory, body.kdfMemory), parallelism: pick(kdf.parallelism, body.kdfParallelism) });
  let user: Buffer;
  try { user = unseal(sealed, key); }
  catch (e) { throw e instanceof VaultSignInError ? new SecretError("The master password is not right.", 401, "password") : e; }
  keyOf(user);
  return { grant: { ...open, key: user.toString("base64") }, url: server, account };
}

async function get(g: Pick<BitwardenGrant, "server">, token: Token, path: string, net: VaultNet): Promise<Dict> {
  const url = hosts(g.server).api + path, r = await ask(net, url, { headers: { ...CLIENT, Authorization: `Bearer ${token.access}` } });
  if (r.status === 401) throw new VaultSignInError();
  if (path.startsWith("/ciphers/") && (r.status === 400 || r.status === 404)) throw new SecretError(GONE, 404);
  if (r.status !== 200) throw unexpected(url, r.status);
  return dict(small(r.body));
}

/** Ein Eintrag im Klartext, egal in welcher Fassung er lag. */
interface Item { name: string; user: string; password: string; sshKey: string; notes: string; addresses: string[]; fields: { name: string; value: string; type: number }[] }
const EMPTY = { name: "", user: "", password: "", sshKey: "", notes: "", addresses: [], fields: [] };

function itemOf(c: Dict, outer: Key): Item {
  const key = str(c.key) ? unsealKey(str(c.key), outer) : outer;
  let whole: Dict = {};
  // In `data` legen manche Server auch die alten Felder ab; nur mit `format_version` ist es ein versiegelter Eintrag.
  if (str(c.data).includes("format_version")) try { whole = dict(JSON.parse(str(c.data))); } catch { /* dann eben die Felder */ }
  if ("format_version" in whole) {
    const cek = unsealKey(str(whole.wrapped_cek), key);
    if (whole.format_version !== 1 || Buffer.isBuffer(cek)) throw new SecretError(TOO_NEW, 501);
    let opened: Dict;
    try { opened = dict(openEnvelope(Buffer.from(str(whole.envelope), "base64"), cek)); } catch { throw new SecretError(TOO_NEW, 501); }
    if (opened.version !== "1") throw new SecretError(TOO_NEW, 501);
    const all = dict(opened.content), kind = dict(all.typeData);
    return { ...EMPTY, name: str(all.name), notes: str(all.notes), fields: list(all.fields).map(dict).map((f) => ({ name: str(f.name), value: str(f.value), type: Number(f.type) })),
      ...(kind.type === "login" ? { user: str(kind.username), password: str(kind.password), addresses: list(kind.uris).map((u) => str(dict(u).uri)) } : kind.type === "sshKey" ? { sshKey: str(kind.privateKey) } : {}) };
  }
  const open = (v: unknown) => (str(v) ? unseal(str(v), key).toString("utf8") : ""), login = dict(c.login), uris = list(login.uris).map((u) => dict(u).uri);
  return { name: open(c.name), user: open(login.username), password: open(login.password), sshKey: open(dict(c.sshKey).privateKey), notes: open(c.notes), addresses: (uris.length ? uris : [login.uri]).map(open),
    fields: list(c.fields).map(dict).map((f) => ({ name: open(f.name), value: open(f.value), type: Number(f.type) })) };
}
/** Was davon ein Zugang sein kann. Text (0) und Verborgen (1); Häkchen und Verweise sind keine. */
function fieldsOf(i: Item, note: boolean): EntryField[] {
  const count = new Map<string, number>();
  return useful([
    { id: "password", label: "Password", value: i.password, hidden: true },
    { id: "sshKey", label: "SSH key", value: i.sshKey, hidden: true },
    // Gleiche Namen bekommen eine Nummer.
    ...i.fields.filter((f) => f.type <= 1).map((f) => {
      const label = f.name || "Field", n = (count.get(label) ?? 0) + 1;
      count.set(label, n);
      return { id: `field:${n}:${label}`, label, value: f.value, hidden: f.type === 1 };
    }),
    { id: "notes", label: "Note", value: i.notes, hidden: note },
  ]);
}
const isNote = (c: Dict) => Number(c.type) === 2;
/** Logins, Notizen, SSH-Schlüssel. Karten, Ausweise und Konten sind keine Zugänge. */
const KINDS = new Set([1, 2, 5]);

export function openBitwarden(g: BitwardenGrant): Vault {
  const own = keyOf(Buffer.from(g.key, "base64"));
  let token: Token | undefined, shared: Map<string, Key> | undefined;
  const load = async (path: string, net: VaultNet): Promise<Dict> => {
    if (!token || token.until < Date.now()) token = await signIn(g, net);
    try { return await get(g, token, path, net); }
    catch (e) {
      if (!(e instanceof VaultSignInError)) throw e;
      token = await signIn(g, net);
      return get(g, token, path, net);
    }
  };
  const orgKeys = (profile: Dict) => {
    const keys = new Map<string, Key>(), orgs = list(profile.organizations).map(dict).filter((o) => str(o.key));
    const wrapped = str(profile.privateKey) || str(dict(dict(profile.accountKeys).publicKeyEncryptionKeyPair).wrappedPrivateKey);
    if (orgs.length && wrapped) {
      const rsa = createPrivateKey({ key: unseal(wrapped, own), format: "der", type: "pkcs8" });
      // Eine Organisation, deren Schlüssel sich nicht öffnen lässt, sperrt nicht den Rest des Tresors.
      for (const o of orgs) try { keys.set(str(o.id), keyOf(unwrap(str(o.key), rsa))); } catch { /* ihre Einträge fehlen */ }
    }
    return shared = keys;
  };
  const keyFor = (c: Dict, keys: Map<string, Key>) => (str(c.organizationId) ? keys.get(str(c.organizationId)) : own);
  // Einträge, die Bitwarden nur nach erneuter Eingabe des Master-Passworts zeigt, gibt auch Based nicht heraus.
  const usable = (c: Dict) => !c.deletedDate && Number(c.reprompt ?? 0) === 0 && KINDS.has(Number(c.type));
  return {
    async list(net) {
      const all = await load("/sync?excludeDomains=true", net), profile = dict(all.profile), keys = orgKeys(profile), entries: Entry[] = [];
      const places = new Map(list(profile.organizations).map(dict).map((o) => [str(o.id), str(o.name)] as const));
      for (const f of list(all.folders).map(dict)) try { places.set(str(f.id), unseal(str(f.name), own).toString("utf8")); } catch { /* ohne Ordnernamen */ }
      let broken: unknown;
      for (const c of list(all.ciphers).map(dict)) {
        const key = usable(c) ? keyFor(c, keys) : undefined;
        if (key) try {
          const i = itemOf(c, key), where = places.get(str(c.organizationId)) ?? places.get(str(c.folderId));
          if (fieldsOf(i, isNote(c)).some((f) => f.hidden)) entries.push({ id: str(c.id), name: i.name, ...(i.user ? { user: i.user } : {}), places: placesOf(i.addresses), ...(where ? { where } : {}) });
        } catch (e) { broken = e; }
      }
      // Ging gar nichts auf, stimmt der Schlüssel nicht; ein einzelner kaputter Eintrag fehlt nur.
      if (!entries.length && broken) throw broken;
      return entries;
    },
    async read(id, net): Promise<OpenEntry> {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new SecretError(GONE, 404);
      const c = await load(`/ciphers/${id}`, net);
      if (!usable(c)) throw new SecretError(GONE, 404);
      const org = str(c.organizationId);
      if (org && !shared?.has(org)) orgKeys(await load("/accounts/profile", net));
      const key = keyFor(c, shared ?? new Map());
      if (!key) throw new SecretError(GONE, 404);
      const i = itemOf(c, key);
      return { name: i.name, ...(i.user ? { user: i.user } : {}), places: placesOf(i.addresses), fields: fieldsOf(i, isNote(c)) };
    },
  };
}
