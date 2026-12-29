// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Passwort-Tresore anbinden (Elijá, 28.12.2026: „alle“): Vaultwarden, Bitwarden, 1Password, HashiCorp Vault, OpenBao,
// Infisical. Der Besitzer verbindet einen Tresor und sucht daraus einzelne Einträge aus; nur die werden zu Zugängen für
// Agenten (secrets.ts), jeder an sein Ziel gebunden. Den Tresor selbst sieht kein Agent, auch keine Namen daraus.
// Werte werden bei jedem Gebrauch frisch geholt und nie abgelegt. Es wird nur gelesen, nie in den Tresor geschrieben.
import { randomUUID } from "node:crypto";
import type { SavedVault, VaultEntry, VaultEntryFields, VaultKind } from "@based/brain/secrets";
import { isPrivateKey, SecretError } from "./secrets-net.js";
import type { VaultRef } from "./secrets.js";
import { connectBitwarden, openBitwarden, type BitwardenGrant, type BitwardenInput } from "./vault-bitwarden.js";
import { connectInfisical, connectKV, openInfisical, openKV, type InfisicalGrant, type InfisicalInput, type KVGrant, type KVInput } from "./vault-kv.js";
import { GONE, VaultSignInError, type Vault, type VaultNet } from "./vault-net.js";
import { connectOnePassword, openOnePassword, type OnePasswordGrant, type OnePasswordInput } from "./vault-onepassword.js";

export interface VaultRow extends SavedVault { sealed: string }
export interface VaultInput extends BitwardenInput, OnePasswordInput, KVInput, InfisicalInput { kind: VaultKind; label: string }
type Grant = BitwardenGrant | OnePasswordGrant | KVGrant | InfisicalGrant;

export interface VaultsOptions {
  rows(): VaultRow[];
  save(rows: VaultRow[]): void;
  seal(aad: string, value: unknown): string;
  open<T>(aad: string, sealed: string): T | undefined;
  now(): number;
  fetch: typeof fetch;
}

const MAX_VAULTS = 10, MAX_ENTRIES = 5000;
const aad = (r: Pick<VaultRow, "id" | "kind">) => `vault:${r.id}:${r.kind}`;
const info = ({ sealed: _, ...r }: VaultRow): SavedVault => r;
const line = (s: string, max: number) => s.replace(/[\s\p{C}]+/gu, " ").trim().slice(0, max);

async function connect(i: VaultInput, net: VaultNet): Promise<{ grant: Grant; url?: string; account?: string }> {
  switch (i.kind) {
    case "bitwarden": return connectBitwarden(i, net);
    case "onepassword": return connectOnePassword(i, false);
    case "onepassword-connect": return connectOnePassword(i, true);
    case "kv": return connectKV(i, net);
    case "infisical": return connectInfisical(i);
  }
}
function open(kind: VaultKind, grant: Grant): Vault {
  switch (kind) {
    case "bitwarden": return openBitwarden(grant as BitwardenGrant);
    case "onepassword": case "onepassword-connect": return openOnePassword(grant as OnePasswordGrant);
    case "kv": return openKV(grant as KVGrant);
    case "infisical": return openInfisical(grant as InfisicalGrant);
  }
}

export class Vaults {
  /** Offene Anmeldungen, nur im Speicher; die Fassung (`savedAt`) sagt, ob sie noch gilt. */
  private readonly live = new Map<string, { at: number; vault: Vault }>();
  constructor(private readonly o: VaultsOptions) {}

  saved(): SavedVault[] { return this.o.rows().map(info); }

  /** Verbinden oder (`id`) neu anmelden. Abgelegt wird erst, wenn sich der Tresor damit lesen ließ. */
  async connect(input: VaultInput, id: string | undefined, signal?: AbortSignal): Promise<SavedVault> {
    const before = id === undefined ? undefined : this.row(id), net = { fetch: this.o.fetch, signal };
    if (before && before.kind !== input.kind) throw new SecretError("This is another kind of vault. Connect it as a new one.", 409);
    if (!before && this.o.rows().length >= MAX_VAULTS) throw new SecretError("Disconnect a vault first.", 409);
    const { grant, url, account } = await connect(before ? { ...input, ...this.place(before), url: before.url } : input, net), vault = open(input.kind, grant);
    // Zugänge verweisen auf Einträge dieses Tresors: ein anderes Konto dahinter wäre ein anderer Tresor.
    if (before && (before.url !== url || before.account !== account)) throw new SecretError("This is another account or server. Connect it as a new vault.", 409);
    try { await vault.list(net); }
    catch (e) { throw e instanceof VaultSignInError && e.field !== "path" ? new SecretError("The vault did not accept this sign-in.", 401, e.field ?? "token") : e; }
    const now = this.o.now(), key = before?.id ?? randomUUID();
    // Nochmal lesen: in der Zwischenzeit kann ein anderes Gerät etwas geändert haben.
    if (before) this.row(key);
    const row: VaultRow = { id: key, kind: input.kind, label: before?.label ?? this.freeLabel(line(input.label, 80)), ...(url ? { url } : {}), ...(account ? { account } : {}),
      sealed: this.o.seal(aad({ id: key, kind: input.kind }), grant), savedAt: Math.max(now, (before?.savedAt ?? 0) + 1) };
    this.o.save([...this.o.rows().filter((r) => r.id !== key), row]);
    this.live.set(key, { at: row.savedAt, vault });
    return info(row);
  }
  /** Beim neuen Anmelden bleibt, wo gesucht wird: die Einträge hängen daran. */
  private place(row: VaultRow): Pick<VaultInput, "mount" | "path" | "namespace" | "project" | "environment"> {
    if (row.kind !== "kv" && row.kind !== "infisical") return {};
    const old = this.o.open<Partial<KVGrant & InfisicalGrant>>(aad(row), row.sealed);
    if (!old) throw new SecretError("This vault can't be opened any more. Disconnect it and connect it as a new one.", 409);
    return { mount: old.mount, path: old.path, namespace: old.namespace, project: old.project, environment: old.environment };
  }
  private freeLabel(label: string): string {
    const taken = new Set(this.o.rows().map((r) => r.label.toLowerCase()));
    let name = label;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${label} ${i}`;
    return name;
  }
  remove(id: string): boolean {
    const rows = this.o.rows();
    if (!rows.some((r) => r.id === id)) return false;
    this.live.delete(id);
    this.o.save(rows.filter((r) => r.id !== id));
    return true;
  }

  async entries(id: string, signal?: AbortSignal): Promise<{ entries: VaultEntry[]; cut: boolean }> {
    const all = await this.use(id, (v, net) => v.list(net), signal);
    all.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
    return { entries: all.slice(0, MAX_ENTRIES).map((e) => ({ ...e, name: line(e.name, 200) || "Untitled" })), cut: all.length > MAX_ENTRIES };
  }
  async fields(id: string, item: string, signal?: AbortSignal): Promise<VaultEntryFields> {
    const e = await this.use(id, (v, net) => v.read(item, net), signal);
    return { ...(e.user ? { user: e.user } : {}), places: e.places, fields: e.fields.map((f) => ({ id: f.id, label: line(f.label, 80) || "Field", ...(isPrivateKey(f.value) ? { key: true as const } : {}) })) };
  }
  /** Ein Wert, frisch geholt. Nur für secrets.ts. */
  async value(ref: VaultRef, signal?: AbortSignal): Promise<{ value: string; from: { vault: string; item: string; field: string } }> {
    const row = this.row(ref.vault), entry = await this.use(ref.vault, (v, net) => v.read(ref.item, net), signal);
    const field = entry.fields.find((f) => f.id === ref.field);
    if (!field) throw new SecretError(GONE, 404);
    return { value: field.value, from: { vault: row.label, item: line(entry.name, 200), field: line(field.label, 80) } };
  }

  private row(id: string): VaultRow {
    const row = this.o.rows().find((r) => r.id === id);
    if (!row) throw new SecretError("This vault is no longer connected.", 404);
    return row;
  }
  private async use<T>(id: string, job: (vault: Vault, net: VaultNet) => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
    const row = this.row(id);
    let live = this.live.get(id);
    if (!live || live.at !== row.savedAt) {
      const grant = this.o.open<Grant>(aad(row), row.sealed);
      if (!grant) throw new SecretError("This vault can't be opened. Connect it again in Settings, Connections, Passwords and keys.", 409);
      this.live.set(id, live = { at: row.savedAt, vault: open(row.kind, grant) });
    }
    try {
      const result = await job(live.vault, { fetch: this.o.fetch, signal });
      this.mark(row, false);
      return result;
    } catch (e) {
      if (e instanceof VaultSignInError) this.mark(row, true);
      throw e;
    }
  }
  private mark(row: VaultRow, broken: boolean) {
    // Nur die Fassung, mit der gearbeitet wurde: wer inzwischen neu verbunden hat, ist angemeldet.
    const now = this.o.rows().find((r) => r.id === row.id);
    if (!now || now.savedAt !== row.savedAt || (now.signIn === true) === broken) return;
    if (broken) now.signIn = true; else delete now.signIn;
    this.o.save(this.o.rows());
  }
}
