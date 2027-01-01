// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Redact sensitive details“ gilt überall (28.12.2026): Die Einstellung liegt auch am eigenen Server
// (apps/server/src/run-redaction.ts), damit Läufe, die ganz dort laufen, genauso schwärzen. Jedes Gerät gleicht ab:
//
// - Was der Server hat, gilt, solange hier nichts geändert wurde.
// - Was hier geändert wurde, geht zum Server. Hat dort inzwischen jemand anders geändert, gilt das Strengere von beidem;
//   ebenso, wenn sich Gerät und Server zum ersten Mal sehen. Ein Gerät ohne eigene Wahl übernimmt nur.
// - „Ask before sending“ bleibt Sache des Geräts.
import { workspaceKey } from "../shell/localWorkspace.js";
import { REDACT_KINDS, type RedactKind } from "@based/brain";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import { call, failure, unsupported } from "../shell/account.js";
import type { SyncConfig } from "../worker/protocol.js";
import { brainSettings, type BrainSettingsStore } from "./settings.js";

export interface RedactValue { enabled: boolean; kinds: RedactKind[]; names: string[] }
/** `none`: kein eigener Server. `old`: er kennt die Einstellung nicht. `failed`: gerade nicht erreichbar, neuer Versuch folgt. */
export type RedactSyncState = "none" | "synced" | "old" | "failed";

const KEY = workspaceKey("based.brain.redact-server");
/** Beim Tippen von Namen nicht nach jedem Buchstaben senden. */
const WAIT_MS = 800;
const RETRY_MS = 60_000;

const clean = (v: { enabled?: unknown; kinds?: unknown; names?: unknown }): RedactValue => ({
  enabled: v.enabled === true,
  kinds: REDACT_KINDS.filter((k) => Array.isArray(v.kinds) && v.kinds.includes(k)),
  names: [...new Set((Array.isArray(v.names) ? v.names : []).filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter((n) => n && n.length <= 200))],
});
const same = (a: RedactValue, b: RedactValue) => JSON.stringify(a) === JSON.stringify(b);
const untouched = (v: RedactValue) => !v.enabled && !v.names.length && v.kinds.length === REDACT_KINDS.length;
const stricter = (a: RedactValue, b: RedactValue): RedactValue => {
  // Was ein ausgeschalteter Stand auswählt, hat nie gegolten: Es nimmt dem eingeschalteten nichts und gibt ihm keine Arten dazu.
  const on = [a, b].filter((v) => v.enabled), from = on.length ? on : [a, b];
  return { enabled: on.length > 0, kinds: REDACT_KINDS.filter((k) => from.some((v) => v.kinds.includes(k))), names: [...new Set([...a.names, ...b.names])] };
};

/** Der letzte Stand, in dem dieses Gerät und dieser Server einig waren. */
interface Agreed { url: string; updatedAt: number; value: RedactValue }
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

export class RedactSync {
  private state: RedactSyncState = "none";
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private stopped = false;

  constructor(private readonly server: () => SyncConfig | undefined, private readonly settings: BrainSettingsStore = brainSettings(), private readonly storage: () => Storage | undefined = () => globalThis.localStorage) {}

  getState = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(state: RedactSyncState) {
    if (state === this.state) return;
    this.state = state;
    for (const fn of this.listeners) fn();
  }

  private local = (): RedactValue => clean(this.settings.getState().redact);
  private agreed(url: string): Agreed | undefined {
    try {
      const a = JSON.parse(this.storage()?.getItem(KEY) ?? "null") as Agreed | null;
      return a && a.url === url && typeof a.updatedAt === "number" && a.value ? { url, updatedAt: a.updatedAt, value: clean(a.value) } : undefined;
    } catch { return undefined; }
  }
  private agree(url: string, updatedAt: number, value: RedactValue) {
    // Lässt es sich nicht merken, gilt beim nächsten Mal das Strengere.
    try { this.storage()?.setItem(KEY, JSON.stringify({ url, updatedAt, value } satisfies Agreed)); } catch { /* voller Speicher */ }
  }

  /** Jetzt abgleichen; läuft schon einer, danach noch einmal. */
  sync(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      do { this.again = false; await this.once(); } while (this.again && !this.stopped);
    })().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async once() {
    clearTimeout(this.timer);
    const server = this.server();
    if (!server) return this.set("none");
    try {
      const r = await call(server.url, "/agents/v1/redaction", { token: server.token });
      // Mitglieder und Gäste (403) starten keine Läufe des Besitzers: für sie gibt es hier nichts abzugleichen.
      if (r.status === 403 || r.status === 401) return this.set("none");
      if (unsupported(r)) return this.set("old");
      if (!r.ok) throw await failure(r, "");
      const data = await r.json() as Record<string, unknown>;
      const theirs = data.configured === true ? clean(data) : undefined, at = typeof data.updatedAt === "number" ? data.updatedAt : 0;
      const mine = this.local(), last = this.agreed(server.url);
      const changed = last ? !same(mine, last.value) : !untouched(mine);
      if (!theirs) {
        if (changed || !untouched(mine)) await this.push(server, mine);
      } else if (!changed) this.adopt(server, theirs, at);
      else if (last && last.updatedAt === at) await this.push(server, mine);
      else {
        const both = stricter(mine, theirs);
        if (same(both, theirs)) this.adopt(server, theirs, at); else { this.keep(both); await this.push(server, both); }
      }
      this.set("synced");
    } catch {
      this.set("failed");
      this.later(RETRY_MS);
    }
  }
  private adopt(server: SyncConfig, value: RedactValue, at: number) {
    this.agree(server.url, at, value);
    this.keep(value);
  }
  private keep(value: RedactValue) {
    if (!same(this.local(), value)) this.settings.update((s) => ({ ...s, redact: { ...s.redact, ...value } }));
  }
  private async push(server: SyncConfig, value: RedactValue) {
    const r = await call(server.url, "/agents/v1/redaction", { token: server.token, body: value });
    if (!r.ok) throw await failure(r, "");
    const data = await r.json() as { updatedAt?: unknown };
    this.agree(server.url, typeof data.updatedAt === "number" ? data.updatedAt : 0, value);
  }

  private later(ms: number) {
    clearTimeout(this.timer);
    if (!this.stopped) this.timer = setTimeout(() => void this.sync(), ms);
  }
  /** `onServer` meldet eine andere Verbindung. */
  start(onServer: (fn: () => void) => () => void): () => void {
    this.stopped = false;
    void this.sync();
    const off = [
      this.settings.subscribe(() => {
        const server = this.server(), last = server && this.agreed(server.url);
        if (server && !(last && same(this.local(), last.value))) this.later(WAIT_MS);
      }),
      onServer(() => void this.sync()),
    ];
    // Ein anderes Gerät kann es geändert haben, während dieses im Hintergrund war.
    const seen = () => { if (document.visibilityState === "visible") void this.sync(); };
    globalThis.document?.addEventListener("visibilitychange", seen);
    return () => {
      this.stopped = true;
      clearTimeout(this.timer);
      for (const f of off) f();
      globalThis.document?.removeEventListener("visibilitychange", seen);
    };
  }
}

let shared: RedactSync | undefined;
export const redactSync = (): RedactSync => (shared ??= new RedactSync(() => (isGuest() ? undefined : syncConfig.get())));
export const startRedactSync = (): (() => void) => redactSync().start(syncConfig.subscribe);
