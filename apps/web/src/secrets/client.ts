// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zugänge für Agenten (@based/brain/secrets), Seite der App: zeigt, was am Server liegt und worum Agenten bitten, und
// schickt neue Werte dorthin. Ein Wert steht nur im Feld und in der einen Anfrage, nie in diesem Zustand.
import type { JSONValue } from "@based/core";
import type { ToolHost, ToolResult } from "@based/brain";
import { secretTools, type SavedSecret, type SavedVault, type SecretsState, type SecretTarget, type VaultEntry, type VaultEntryFields, type VaultKind } from "@based/brain/secrets";
import { serverAccess } from "../mail/store.js";
import { syncConfig } from "../shell/storage.js";

export interface SecretsView extends SecretsState { /** Der Server kennt Zugänge und hat geantwortet. */ available: boolean; /** Bitten, die hier beantwortet wurden: Kennung → Name des Zugangs, `null` nach „Not now“. */ answered: Readonly<Record<string, string | null>> }
/** Getippt, oder wo der Wert in einem Tresor steht. */
export type SecretGiven = { value: string; passphrase?: string } | { from: { vault: string; item: string; field: string } };
export type SecretEntry = SecretGiven & { ask?: string; label?: string; user?: string; target?: Partial<SecretTarget>; free?: boolean };
/** Anmeldung an einem Tresor: je Art andere Felder (apps/server/src/vaults.ts). Geht einmal an den Server. */
export type VaultSignIn = { kind: VaultKind; label: string } & Readonly<Record<string, string>>;
export class SecretRequestError extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

type Server = { url: string; token: string };
const NONE: SecretsView = { available: false, manage: false, saved: [], asks: [], answered: {} };

export class SecretsClient {
  private view = NONE;
  private readonly listeners = new Set<() => void>();
  private asked = 0;

  constructor(private readonly o: { server: () => Promise<Server | undefined>; fetch?: typeof fetch }) {}

  getState = (): SecretsView => this.view;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(next: SecretsView) {
    if (JSON.stringify(next) === JSON.stringify(this.view)) return;
    this.view = next;
    for (const fn of this.listeners) fn();
  }

  private async send(method: string, path: string, body?: unknown, signal: AbortSignal = AbortSignal.timeout(60_000)): Promise<Response> {
    const s = await this.o.server();
    if (!s) throw new SecretRequestError("Connect your Based server first (Settings → Sync & server).");
    return (this.o.fetch ?? fetch)(`${s.url.replace(/\/+$/, "")}/secrets/v1${path}`, {
      method, headers: { Authorization: `Bearer ${s.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    });
  }

  /** Nachsehen, was am Server liegt. Antwortet er gerade nicht, bleibt der letzte Stand stehen. */
  async refresh(signal: AbortSignal = AbortSignal.timeout(8000)): Promise<void> {
    const mine = ++this.asked;
    if (!(await this.o.server().catch(() => undefined))) { if (mine === this.asked) this.set(NONE); return; }
    try {
      const r = await this.send("GET", "", undefined, signal), b = r.ok ? (await r.json()) as Partial<SecretsState> : undefined;
      if (mine !== this.asked) return;
      if (b) this.set({ available: true, manage: b.manage === true, saved: b.saved ?? [], asks: b.asks ?? [], ...(b.vaults ? { vaults: b.vaults } : {}), answered: this.view.answered });
      else if (r.status < 500) this.set(NONE);
    } catch { /* der letzte Stand gilt */ }
  }

  private async change<T>(method: string, path: string, body?: unknown): Promise<T> {
    let r: Response;
    try { r = await this.send(method, path, body); }
    catch (e) { throw e instanceof SecretRequestError ? e : new SecretRequestError("Your Based server could not be reached. Try again."); }
    const reply = (await r.json().catch(() => ({}))) as { error?: string; field?: string };
    // Schon weg ist auch weg.
    if (!r.ok && !(method === "DELETE" && r.status === 404)) throw new SecretRequestError(reply.error ?? `Your Based server answered with an error (HTTP ${r.status}).`, reply.field);
    return reply as T;
  }
  private answer(id: string, name: string | null) { this.set({ ...this.view, asks: this.view.asks.filter((a) => a.id !== id), answered: { ...this.view.answered, [id]: name } }); }

  async add(entry: SecretEntry): Promise<SavedSecret> {
    const saved = await this.change<SavedSecret>("POST", "", entry);
    if (entry.ask) this.answer(entry.ask, saved.label);
    await this.refresh();
    return saved;
  }
  async replace(id: string, value: SecretGiven): Promise<SavedSecret> {
    const saved = await this.change<SavedSecret>("PUT", `/${id}`, value);
    await this.refresh();
    return saved;
  }
  async setFree(id: string, free: boolean): Promise<void> { await this.change("PUT", `/${id}/free`, { free }); await this.refresh(); }
  async remove(id: string): Promise<void> { await this.change("DELETE", `/${id}`); await this.refresh(); }
  async decline(ask: string): Promise<void> { await this.change("DELETE", `/asks/${ask}`); this.answer(ask, null); await this.refresh(); }

  /** Tresor verbinden oder (`id`) neu anmelden. */
  async connectVault(input: VaultSignIn, id?: string): Promise<SavedVault> {
    const saved = await this.change<SavedVault>(id ? "PUT" : "POST", id ? `/vaults/${id}` : "/vaults", input);
    await this.refresh();
    return saved;
  }
  async disconnectVault(id: string): Promise<void> { await this.change("DELETE", `/vaults/${id}`); await this.refresh(); }
  /** Was in einem Tresor liegt, ohne Werte. Wird jedes Mal frisch geholt und nirgends abgelegt. */
  async vaultEntries(id: string): Promise<{ entries: VaultEntry[]; cut: boolean }> { return this.look(() => this.change("GET", `/vaults/${id}/items`)); }
  async vaultFields(id: string, item: string): Promise<VaultEntryFields> { return this.look(() => this.change("POST", `/vaults/${id}/fields`, { item })); }
  /** Nimmt der Tresor die Anmeldung nicht mehr an, steht das danach am Tresor. */
  private async look<T>(job: () => Promise<T>): Promise<T> {
    try { return await job(); }
    catch (e) { void this.refresh(); throw e; }
  }

  /** Die Werkzeuge für einen Chat, der in der App läuft (API-Schlüssel). Angemeldet wird sich auch dann am Server. */
  async tools(): Promise<ToolHost | undefined> {
    await this.refresh(AbortSignal.timeout(1800));
    if (!this.view.available || !this.view.manage) return undefined;
    const tool = async <T>(body: unknown, signal?: AbortSignal): Promise<T> => {
      const limit = AbortSignal.timeout(180_000);
      const r = await this.send("POST", "/tools", body, signal ? AbortSignal.any([signal, limit]) : limit);
      const reply = (await r.json().catch(() => ({}))) as T & { error?: string };
      if (!r.ok) throw new Error(reply.error ?? `HTTP ${r.status}`);
      return reply;
    };
    return secretTools({
      saved: () => this.view.saved,
      settle: async (name, input, signal) => (await tool<{ input: JSONValue }>({ name, input, settle: true }, signal)).input,
      call: async (name, input, signal) => {
        try { return await tool<ToolResult>({ name, input }, signal); }
        catch (e) { return { text: e instanceof Error ? e.message : "The request failed.", isError: true }; }
      },
    });
  }
}

let shared: SecretsClient | undefined;
export function secretsClient(): SecretsClient {
  if (shared) return shared;
  const client = shared = new SecretsClient({ server: serverAccess });
  syncConfig.subscribe(() => void client.refresh());
  globalThis.addEventListener?.("focus", () => void client.refresh());
  void client.refresh();
  return client;
}
