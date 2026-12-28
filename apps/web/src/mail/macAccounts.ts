// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá, 28.12.2026: ein am Mac verbundenes Mailkonto soll auf allen Geräten und im Web verfügbar sein. Neue Konten
// legt die App am Based-Server an (`serverAccess`). Wer sein Konto schon hatte, bevor die Mac-App mit einem Server
// verbunden war, dessen Konto blieb im lokalen Server liegen, und niemand zeigte es mehr. Hier stehen diese Konten;
// `share` legt eines am Server an (apps/server/src/mail/share.ts). Ohne Klick wandert kein Passwort.
import type { MailAccount } from "@based/brain/mail";
import { localServer } from "../desktop/localServer.js";
import { syncConfig } from "../shell/storage.js";
import { mailStore, type MailStore } from "./store.js";

type Server = { url: string; token: string };
const base = (url: string) => url.replace(/\/+$/, "");
const login = (a: MailAccount) => [a.email, a.user, a.imap?.host].join("\n").toLowerCase();

/** Konten am Mac, die der Based-Server nicht hat. */
export const onlyOnMac = (mac: readonly MailAccount[], server: readonly MailAccount[]): MailAccount[] => {
  const there = new Set(server.map(login));
  return mac.filter((a) => !there.has(login(a)));
};

export class MacMailAccounts {
  private list: readonly MailAccount[] = [];
  private mac: readonly MailAccount[] = [];
  private readonly listeners = new Set<() => void>();
  private off: (() => void) | undefined;
  private asked = "";
  private run = 0;

  constructor(private readonly o: { store?: () => MailStore; local?: () => Promise<Server | undefined>; watchLocal?: (fn: () => void) => () => void } = {}) {}

  private store() { return (this.o.store ?? mailStore)(); }
  private local() { return this.o.local ? this.o.local() : localServer().syncConfig().catch(() => undefined); }

  getState = (): readonly MailAccount[] => this.list;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    if (!this.off) {
      const again = () => { void this.refresh(); };
      const offs = [this.store().subscribe(() => this.publish()), syncConfig.subscribe(again), this.o.watchLocal ? this.o.watchLocal(again) : localServer().subscribe(again)];
      this.off = () => { for (const f of offs) f(); };
      again();
    }
    return () => {
      this.listeners.delete(fn);
      if (!this.listeners.size) { this.off?.(); this.off = undefined; this.asked = ""; }
    };
  };

  /** Beide Server, wenn die App mit einem anderen als dem lokalen abgleicht. */
  private async servers(): Promise<{ from: Server; to: Server } | undefined> {
    const to = syncConfig.get(), from = to?.url ? await this.local() : undefined;
    return to?.url && from && base(to.url) !== base(from.url) ? { from, to } : undefined;
  }

  async refresh(force = false): Promise<void> {
    const run = ++this.run, s = await this.servers();
    if (run !== this.run) return;
    // Der lokale Server meldet jeden Schritt; gefragt wird nur, wenn sich eine der beiden Adressen geändert hat.
    const key = s ? `${s.from.url}\n${s.to.url}` : "";
    if (!force && key === this.asked) return;
    this.asked = key;
    let mac: readonly MailAccount[] = [];
    if (s) {
      try {
        const res = await fetch(`${base(s.from.url)}/mail/v1/accounts`, { headers: { Authorization: `Bearer ${s.from.token}` }, signal: AbortSignal.timeout(15_000) });
        if (res.ok) mac = ((await res.json()) as { accounts: MailAccount[] }).accounts;
      } catch { this.asked = ""; }
    }
    if (run !== this.run) return;
    this.mac = mac;
    this.publish();
  }

  private publish() {
    const { availability, error, accounts } = this.store().getState();
    // Solange der Server seine Konten nicht genannt hat, ist nicht bekannt, was fehlt.
    const next = availability === "ready" && !error ? onlyOnMac(this.mac, accounts) : [];
    if (next.length === this.list.length && next.every((a, i) => a === this.list[i])) return;
    this.list = next;
    for (const fn of this.listeners) fn();
  }

  /** Dieses Konto am Based-Server anlegen; danach steht es auf allen Geräten. */
  async share(id: string): Promise<void> {
    const s = await this.servers();
    if (!s) throw new Error("Connect your Based server first (Settings → Sync & server).");
    const res = await fetch(`${base(s.from.url)}/mail/v1/accounts/${encodeURIComponent(id)}/share`, {
      method: "POST", signal: AbortSignal.timeout(90_000), headers: { Authorization: `Bearer ${s.from.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ url: s.to.url, token: s.to.token }),
    });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The local server answered ${res.status}.`);
    await this.store().refresh();
    await this.refresh(true);
  }
}

let shared: MacMailAccounts | undefined;
export const macMailAccounts = (): MacMailAccounts => (shared ??= new MacMailAccounts());
