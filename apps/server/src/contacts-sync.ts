// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kontakte-Abgleich mit dem Handy in beide Richtungen (Elijá, 14.12.2026). Der Server gleicht die Personen mit dem
// Adressbuch des iCloud-Kontos ab (oder Fastmail, Infomaniak, Nextcloud – jedes Konto unter Connections, das einen
// Kalender über CalDAV hat, mit demselben Login auch Kontakte über CardDAV). Die Kontakte-App bringt das Adressbuch
// selbst auf iPhone, Mac und Watch; am Handy ist nichts einzurichten, und Tailscale muss dafür nicht laufen.
//
// Läuft alle 5 Minuten und kurz nach Änderungen an Personen in Based. Stand je Konto in `<db>.contacts.json`
// (Karte ↔ Person, letzter gemeinsamer Stand); die Regeln stehen in packages/brain/src/crm/contacts-sync.ts.
//
// Routen (nur Besitzer): GET /contacts/v1/sync, PUT /contacts/v1/sync/:id { enabled }, POST /contacts/v1/sync/:id/run
// { allowDeletes? }.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { WorkspaceStore } from "@based/core";
import { CalDavError, type CalDavFetch } from "@based/brain/calendar";
import { CardDavClient, carddavServerFor, syncContacts, type ContactsSyncReport, type ContactsSyncState } from "@based/brain/crm";
import type { CalDavAccounts } from "./caldav.js";
import type { Logger } from "./log.js";
import { error, json, type Router } from "./router.js";

interface AccountSync {
  enabled: boolean;
  /** Name des Adressbuchs (Anzeige). */
  bookName?: string | undefined;
  state: ContactsSyncState;
  lastRunMs?: number | undefined;
  error?: string | undefined;
  report?: ContactsSyncReport | undefined;
}

export interface ContactsSyncStatus {
  id: string;
  name: string;
  user: string;
  enabled: boolean;
  book?: string | undefined;
  /** Personen, die mit einer Karte verbunden sind. */
  linked: number;
  lastRunMs?: number | undefined;
  error?: string | undefined;
  report?: ContactsSyncReport | undefined;
}

export interface ContactsSyncOptions {
  store: () => WorkspaceStore;
  caldav: CalDavAccounts;
  log: Logger;
  file?: string | undefined;
  fetch?: CalDavFetch | undefined;
  intervalMs?: number | undefined;
  /** Wartezeit nach einer Änderung in Based. */
  debounceMs?: number | undefined;
  now?: () => number;
}

export const contactsFile = (db: string | undefined) => (db === undefined || db === ":memory:" ? undefined : db.replace(/(\.sqlite)?$/, ".contacts.json"));

const nodeFetch: CalDavFetch = async (url, init) => {
  const res = await fetch(url, { ...init, redirect: "follow", signal: AbortSignal.timeout(60_000) });
  return { status: res.status, headers: res.headers, text: () => res.text() };
};

export class ContactsSync {
  private accounts: Record<string, AccountSync> = {};
  private queue: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private soon: ReturnType<typeof setTimeout> | undefined;
  private first: ReturnType<typeof setTimeout> | undefined;
  private unobserve: (() => void) | undefined;
  private readonly fetchFn: CalDavFetch;

  constructor(private readonly o: ContactsSyncOptions) {
    this.fetchFn = o.fetch ?? nodeFetch;
    if (o.file && existsSync(o.file)) {
      try { this.accounts = (JSON.parse(readFileSync(o.file, "utf8")) as { accounts?: Record<string, AccountSync> }).accounts ?? {}; } catch { this.accounts = {}; }
    }
  }

  private save() {
    if (!this.o.file) return;
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, accounts: this.accounts }), { mode: 0o600 });
    renameSync(tmp, this.o.file);
  }

  start() {
    this.timer = setInterval(() => void this.runAll(), this.o.intervalMs ?? 5 * 60_000);
    this.timer.unref?.();
    // Nach Änderungen in Based bald abgleichen (ein Lauf ohne Änderungen kostet einen PROPFIND).
    this.unobserve = this.o.store().observe(() => {
      if (!Object.values(this.accounts).some((a) => a.enabled)) return;
      if (this.soon) clearTimeout(this.soon);
      this.soon = setTimeout(() => void this.runAll(), this.o.debounceMs ?? 20_000);
      this.soon.unref?.();
    });
    this.first = setTimeout(() => void this.runAll(), 5_000);
    this.first.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
    if (this.first) clearTimeout(this.first);
    this.unobserve?.();
  }

  status(): ContactsSyncStatus[] {
    return this.o.caldav.accounts().map((a) => {
      const s = this.accounts[a.id];
      return {
        id: a.id, name: a.name, user: a.user, enabled: s?.enabled === true, linked: Object.keys(s?.state.cards ?? {}).length,
        ...(s?.bookName ? { book: s.bookName } : {}), ...(s?.lastRunMs ? { lastRunMs: s.lastRunMs } : {}),
        ...(s?.error ? { error: s.error } : {}), ...(s?.report ? { report: s.report } : {}),
      };
    });
  }

  /** Ein- oder ausschalten; beim Einschalten gleich abgleichen. Ausschalten behält die Zuordnung (kein Doppeltes beim Wiedereinschalten). */
  async setEnabled(id: string, enabled: boolean): Promise<ContactsSyncStatus | undefined> {
    if (!this.o.caldav.accounts().some((a) => a.id === id)) return undefined;
    const s = this.accounts[id] ?? { enabled: false, state: { cards: {} } };
    s.enabled = enabled;
    this.accounts[id] = s;
    this.save();
    if (enabled) await this.run(id);
    return this.status().find((a) => a.id === id);
  }

  async runAll() {
    for (const id of Object.keys(this.accounts)) if (this.accounts[id]!.enabled) await this.run(id);
  }

  /** Abgleich eines Kontos; nie zwei zugleich. Fehler landen im Status, nicht beim Aufrufer. */
  async run(id: string, o: { allowDeletes?: boolean } = {}): Promise<void> {
    const job = (this.queue ?? Promise.resolve()).then(() => this.runOnce(id, o));
    this.queue = job.catch(() => undefined);
    await job;
  }

  private async runOnce(id: string, o: { allowDeletes?: boolean }) {
    const s = this.accounts[id];
    const creds = this.o.caldav.credentials(id);
    if (!s?.enabled) return;
    if (!creds) { s.error = "This account is no longer connected."; this.save(); return; }
    const now = this.o.now ?? Date.now;
    try {
      const client = new CardDavClient({ server: carddavServerFor(creds.server), user: creds.user, password: creds.password }, this.fetchFn);
      if (!s.state.book) {
        const books = await client.addressBooks();
        // iCloud hat genau eines („card“); sonst das erste, bevorzugt eines mit „Default“/„Contacts“ im Namen.
        const book = books.find((b) => /default|contacts|kontakte|card/i.test(b.name)) ?? books[0];
        if (!book) throw new CalDavError("This account has no address book.", 404);
        s.state = { cards: {}, book: book.url };
        s.bookName = book.name;
      }
      const r = await syncContacts(this.o.store(), client.book(s.state.book!), s.state, o);
      s.state = r.state;
      s.report = r.report.unchanged ? s.report : r.report;
      s.error = r.report.held ? `${r.report.held.inBased + r.report.held.onPhone} contacts disappeared at once. Nothing was deleted; confirm to apply.` : undefined;
      s.lastRunMs = now();
      if (!r.report.unchanged) this.o.log.info("contacts sync", { account: id, ...flat(r.report) });
    } catch (e) {
      s.error = e instanceof CalDavError ? e.message : "The contacts sync failed.";
      s.lastRunMs = now();
      this.o.log.warning("contacts sync failed", { account: id, error: e instanceof Error ? e.message : String(e) });
    }
    this.save();
  }
}

const flat = (r: ContactsSyncReport) => ({ added: r.added, updated: r.updated, archived: r.archived, addedOnPhone: r.addedOnPhone, updatedOnPhone: r.updatedOnPhone, deletedOnPhone: r.deletedOnPhone, linked: r.linked });

export function registerContactsSyncRoutes(router: Router, sync: ContactsSync) {
  router.add("GET", "/contacts/v1/sync", async () => json({ accounts: sync.status() }));
  router.add("PUT", "/contacts/v1/sync/:id", async ({ params, body }) => {
    let enabled: unknown;
    try { enabled = (JSON.parse(body.toString("utf8")) as { enabled?: unknown }).enabled; } catch { return error("JSON body expected", 400); }
    if (typeof enabled !== "boolean") return error("enabled: boolean expected", 400);
    const s = await sync.setEnabled(params.id!, enabled);
    return s ? json(s) : error("no such account", 404);
  });
  router.add("POST", "/contacts/v1/sync/:id/run", async ({ params, body }) => {
    let allowDeletes = false;
    try { allowDeletes = body.length ? (JSON.parse(body.toString("utf8")) as { allowDeletes?: unknown }).allowDeletes === true : false; } catch { return error("JSON body expected", 400); }
    if (!sync.status().some((a) => a.id === params.id)) return error("no such account", 404);
    await sync.run(params.id!, { allowDeletes });
    return json(sync.status().find((a) => a.id === params.id));
  });
}
