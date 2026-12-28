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
import { ContactSources, isDavProvider, microsoftClient, type StoredContactSource } from "./contact-sources.js";
import { configuredClient } from "./mail/gmail.js";
import type { MailService } from "./mail/service.js";
import { limitedText, type CalDavAccounts } from "./caldav.js";
import type { Logger } from "./log.js";
import { error, json, type Router } from "./router.js";

interface AccountSync {
  source?: StoredContactSource;
  enabled: boolean;
  /** Name des Adressbuchs (Anzeige). */
  bookName?: string | undefined;
  state: ContactsSyncState;
  lastRunMs?: number | undefined;
  error?: string | undefined;
  report?: ContactsSyncReport | undefined;
}

export interface ContactsSyncStatus {
  /** Reference only. The mail vault owns the shared credentials. */
  gmailAccountID?: string;
  provider?: StoredContactSource["provider"];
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
  gmail?: Pick<MailService, "gmailContacts"> & Partial<Pick<MailService, "knownGoogleClient">>;
  store: () => WorkspaceStore;
  caldav: CalDavAccounts;
  log: Logger;
  file?: string | undefined;
  fetch?: CalDavFetch | undefined;
  googleFetch?: typeof fetch;
  intervalMs?: number | undefined;
  /** Wartezeit nach einer Änderung in Based. */
  debounceMs?: number | undefined;
  now?: () => number;
}

export const contactsFile = (db: string | undefined) => (db === undefined || db === ":memory:" ? undefined : db.replace(/(\.sqlite)?$/, ".contacts.json"));

export const nodeFetch: CalDavFetch = async (url, init) => {
  const res = await fetch(url, { ...init, redirect: "follow", signal: AbortSignal.timeout(60_000) });
  return { status: res.status, headers: res.headers, text: () => limitedText(res) };
};

export class ContactsSync {
  private accounts: Record<string, AccountSync> = {};
  private queue: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private soon: ReturnType<typeof setTimeout> | undefined;
  private first: ReturnType<typeof setTimeout> | undefined;
  private unobserve: (() => void) | undefined;
  private readonly fetchFn: CalDavFetch;
  readonly sources: ContactSources;

  constructor(private readonly o: ContactsSyncOptions) {
    this.fetchFn = o.fetch ?? nodeFetch;
    this.sources = new ContactSources(this.fetchFn, o.file?.replace(/(\.json)?$/, ".key"), o.googleFetch, o.now);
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

  /** Der Google-Client, den der Server schon kennt. */
  googleClient() { return this.o.gmail?.knownGoogleClient?.() ?? configuredClient(); }

  hasGoogleSource(email: string) {
    return Object.values(this.accounts).some(({ source }) =>
      source?.provider === "google" && source.user.toLowerCase() === email.toLowerCase());
  }

  status(): ContactsSyncStatus[] {
    const separate = Object.entries(this.accounts).flatMap(([id, s]) => s.source ?
      [{ id, name: this.sources.label(s.source), user: s.source.user }] : []);
    const shared = this.o.gmail?.gmailContacts() ?? [];
    const mailboxes = new Map(shared.map(a => [a.id, a.mailbox]));
    const gmail = shared.map(a => ({ id: a.id, user: a.user, name: "Google Contacts" }));
    return [...this.o.caldav.accounts(), ...separate, ...gmail].map((a) => {
      const s = this.accounts[a.id];
      const gmailAccountID = mailboxes.get(a.id);
      return {
        ...(gmailAccountID ? { provider: "google" as const, gmailAccountID } : s?.source ? { provider: s.source.provider } : {}),
        id: a.id, name: a.name, user: a.user, enabled: s?.enabled === true, linked: Object.keys(s?.state.cards ?? {}).length,
        ...(s?.bookName ? { book: s.bookName } : {}), ...(s?.lastRunMs ? { lastRunMs: s.lastRunMs } : {}),
        ...(s?.error ? { error: s.error } : {}), ...(s?.report ? { report: s.report } : {}),
      };
    });
  }

  register({ id, source, book, bookName }: Awaited<ReturnType<ContactSources["finish"]>>) {
    if (source.provider === "google" && this.o.gmail?.gmailContacts().some(a => a.user.toLowerCase() === source.user.toLowerCase()))
      throw new CalDavError("Google Contacts is already available through Gmail. Use Enable contact sync.", 409);
    const prior = this.accounts[id];
    const state = prior?.state.book === book ? prior.state : { cards: {}, book };
    this.accounts[id] = { enabled: false, source, state, bookName };
    this.save();
    return this.status().find((a) => a.id === id)!;
  }

  removeSource(id: string) {
    if (!this.accounts[id]?.source) return false;
    delete this.accounts[id];
    this.save();
    return true;
  }

  /** Ein- oder ausschalten; beim Einschalten gleich abgleichen. Ausschalten behält die Zuordnung (kein Doppeltes beim Wiedereinschalten). */
  async setEnabled(id: string, enabled: boolean): Promise<ContactsSyncStatus | undefined> {
    const account = this.status().find(a => a.id === id);
    if (!account) return undefined;
    const s = this.accounts[id] ?? { enabled: false, state: { cards: {}, ...(account.gmailAccountID ? { book: "google:people/me" } : {}) } };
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
  async run(id: string, o: { allowDeletes?: boolean; approvedDeletions?: string } = {}): Promise<void> {
    const job = (this.queue ?? Promise.resolve()).then(() => this.runOnce(id, o));
    this.queue = job.catch(() => undefined);
    await job;
  }

  private async runOnce(id: string, o: { allowDeletes?: boolean; approvedDeletions?: string }) {
    const s = this.accounts[id];
    if (!s?.enabled) return;
    const shared = id.startsWith("gmail-");
    const gmail = shared ? this.o.gmail?.gmailContacts().find(a => a.id === id) : undefined;
    // A revoked mailbox must never fall back to a CalDAV account. Reconnecting starts paused.
    if (shared && !gmail) { s.enabled = false; this.save(); return; }
    const creds = shared ? undefined : this.o.caldav.credentials(id);
    if (!gmail && !creds && !s.source) { s.error = "This account is no longer connected."; this.save(); return; }
    const now = this.o.now ?? Date.now;
    try {
      const client = creds && new CardDavClient({ server: carddavServerFor(creds.server), user: creds.user, password: creds.password }, this.fetchFn);
      if (client && !s.state.book) {
        const books = await client.addressBooks();
        // iCloud hat genau eines („card“); sonst das erste, bevorzugt eines mit „Default“/„Contacts“ im Namen.
        const book = books.find((b) => /default|contacts|kontakte|card/i.test(b.name)) ?? books[0];
        if (!book) throw new CalDavError("This account has no address book.", 404);
        s.state = { cards: {}, book: book.url };
        s.bookName = book.name;
      }
      const active = () => this.accounts[id] === s && s.enabled && (!gmail || gmail.active());
      const book = gmail ? await gmail.book() : s.source ? await this.sources.book(id, s.source, s.state.book!) : client!.book(s.state.book!);
      if (!active()) return;
      const r = await syncContacts(this.o.store(), book, s.state, { ...o, holdAllDeletes: !!s.source || !!gmail, active });
      s.state = r.state;
      s.report = r.report.unchanged ? s.report : r.report;
      s.error = r.report.held ? `Review deletions before applying them. Based: ${r.report.held.inBased} · Address book: ${r.report.held.onPhone}.` : undefined;
      s.lastRunMs = now();
      if (!r.report.unchanged) this.o.log.info("contacts sync", { account: id, ...flat(r.report) });
    } catch (e) {
      s.error = e instanceof CalDavError ? e.message : "The contacts sync failed.";
      s.lastRunMs = now();
      this.o.log.warning("contacts sync failed", { account: id, error: e instanceof Error ? e.name : "unknown" });
    }
    this.save();
  }
}

const flat = (r: ContactsSyncReport) => ({ added: r.added, updated: r.updated, archived: r.archived, addedOnPhone: r.addedOnPhone, updatedOnPhone: r.updatedOnPhone, deletedOnPhone: r.deletedOnPhone, linked: r.linked });

/** Der Google-Client für die Kontakte-Anmeldung: der aus dem Formular, sonst der am Server hinterlegte. */
export function googleClientFor(clientID: string | undefined, clientSecret: string | undefined, shared = configuredClient()): { id: string; secret: string } {
  const id = clientID?.trim() ?? "";
  if (id || !shared) return { id, secret: clientSecret?.trim() ?? "" };
  return { id: shared.client_id, secret: shared.client_secret };
}

export function registerContactsSyncRoutes(router: Router, sync: ContactsSync) {
  const enroll = (path: string, handler: (data: Record<string, string>) => Promise<unknown>) => {
    router.add("POST", "/contacts/v1/sources/" + path, async ({ body }) => {
      try {
        const fields: unknown = JSON.parse(body.toString("utf8"));
        if (!fields || typeof fields !== "object" || Array.isArray(fields)) return error("Invalid request", 400);
        const data: Record<string, string> = {};
        for (const [key, value] of Object.entries(fields)) if (typeof value === "string") data[key] = value;
        return json(await handler(data));
      } catch (e) {
        return e instanceof CalDavError ? error(e.message, 400) : { status: 502, json: { error: "Could not connect to the contact provider." }, undone: true };
      }
    }, { bodyLimit: 16 * 1024, once: { unsure: "The address book may already be connected. Check Connections before you try again." } });
  };
  enroll("carddav", async (d) => {
    if (!isDavProvider(d.provider)) throw new CalDavError("Choose a contact provider.", 400);
    const result = await sync.sources.addDav(d.provider, d.user?.trim() ?? "", d.password ?? "", d.book, d.server);
    return "choices" in result ? result : sync.register(result);
  });
  router.add("GET", "/contacts/v1/sources/microsoft/client", () => json({ configured: microsoftClient() !== undefined }));
  enroll("microsoft/start", (d) => sync.sources.beginMicrosoft(d.clientID));
  enroll("microsoft/finish", async (d) => {
    const result = await sync.sources.finishMicrosoft(d.state ?? "");
    return "pending" in result ? result : sync.register(result);
  });
  // Einmal eintragen, überall nutzen: kennt der Server schon einen Google-Client (BASED_GMAIL_CLIENT_ID/_SECRET oder den
  // eines verbundenen Gmail-Kontos), fragt das Kontakte-Formular nicht noch einmal danach. Ein eigener Client im Formular geht vor.
  router.add("GET", "/contacts/v1/sources/google/client", () => json({ configured: sync.googleClient() !== undefined }));
  enroll("google/start", async (d) => {
    const client = googleClientFor(d.clientID, d.clientSecret, sync.googleClient());
    return sync.sources.begin(client.id, client.secret, d.redirect ?? "");
  });
  enroll("google/finish", async (d) => sync.register(await sync.sources.finish(d.state ?? "", d.code ?? "")));
  router.add("DELETE", "/contacts/v1/sources/:id", ({ params }) => sync.removeSource(params.id!) ? json({ removed: true }) : error("no such contact source", 404));
  router.add("GET", "/contacts/v1/sync", async () => json({ accounts: sync.status() }));
  router.add("PUT", "/contacts/v1/sync/:id", async ({ params, body }) => {
    let enabled: unknown;
    try { enabled = (JSON.parse(body.toString("utf8")) as { enabled?: unknown }).enabled; } catch { return error("JSON body expected", 400); }
    if (typeof enabled !== "boolean") return error("enabled: boolean expected", 400);
    const s = await sync.setEnabled(params.id!, enabled);
    return s ? json(s) : error("no such account", 404);
  });
  router.add("POST", "/contacts/v1/sync/:id/run", async ({ params, body }) => {
    let allowDeletes = false, approvedDeletions: string | undefined;
    try {
      const data = (body.length ? JSON.parse(body.toString("utf8")) : {}) as { allowDeletes?: unknown; approvedDeletions?: unknown };
      allowDeletes = data.allowDeletes === true;
      if (typeof data.approvedDeletions === "string") approvedDeletions = data.approvedDeletions;
    } catch { return error("JSON body expected", 400); }
    if (!sync.status().some((a) => a.id === params.id)) return error("no such account", 404);
    await sync.run(params.id!, { allowDeletes, ...(approvedDeletions ? { approvedDeletions } : {}) });
    return json(sync.status().find((a) => a.id === params.id));
  });
}
