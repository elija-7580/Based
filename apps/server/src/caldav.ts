// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender mit Schreibrecht (CalDAV: iCloud, Fastmail, Nextcloud …) am Server. Konten liegen in
// `<db>.caldav.json`, Passwörter darin mit AES-256-GCM versiegelt (Schlüssel `<db>.caldav.key`, wie bei Mail).
// Browser dürfen CalDAV-Server nicht direkt ansprechen, also laufen die Werkzeuge hier: für Läufe auf dem Server direkt,
// für den Chat der App über POST /calendar/v1/tool.
//
// Routen (nur Besitzer): GET/POST /calendar/v1/accounts, DELETE /calendar/v1/accounts/:id, POST /calendar/v1/tool.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { CalDavClient, CalDavError, caldavApiOf, eventsInWindow, hasGuests, isRecurring, type CalendarEvent, caldavToolHost, type CalDavAccountInfo, type CalDavFetch } from "@based/brain/calendar";
import type { ToolHost } from "@based/brain";
import type { JSONValue } from "@based/core";
import { MailVault } from "./mail/store.js";
import { error, json, type Router } from "./router.js";

interface Row { id: string; name: string; server: string; user: string; sealed: string }

export interface CalDavAccountsOptions {
  /** Datei der Konten; ohne: nur im Speicher. */
  file?: string | undefined;
  keyFile?: string | undefined;
  fetch?: CalDavFetch | undefined;
  /** Nur Tests: http:// erlauben. */
  allowHttp?: boolean | undefined;
}

export function caldavFiles(db: string | undefined): { file?: string; keyFile?: string } {
  if (db === undefined || db === ":memory:") return {};
  return { file: db.replace(/(\.sqlite)?$/, ".caldav.json"), keyFile: db.replace(/(\.sqlite)?$/, ".caldav.key") };
}

const nodeFetch: CalDavFetch = async (url, init) => {
  const res = await fetch(url, { ...init, redirect: "follow", signal: AbortSignal.timeout(30_000) });
  return { status: res.status, headers: res.headers, text: () => res.text() };
};

export class CalDavAccounts {
  private rows: Row[] = [];
  private readonly vault: MailVault;
  private readonly fetch: CalDavFetch;
  readonly api;
  readonly tools: ToolHost;

  constructor(private readonly o: CalDavAccountsOptions = {}) {
    this.vault = new MailVault(o.keyFile);
    this.fetch = o.fetch ?? nodeFetch;
    if (o.file && existsSync(o.file)) {
      try { this.rows = (JSON.parse(readFileSync(o.file, "utf8")) as { accounts?: Row[] }).accounts ?? []; } catch { this.rows = []; }
    }
    this.api = caldavApiOf(async () => this.rows.flatMap((r) => {
      const password = this.vault.open(r.id, Buffer.from(r.sealed, "base64"));
      return password === undefined ? [] : [{ info: this.info(r), client: new CalDavClient({ server: r.server, user: r.user, password }, this.fetch) }];
    }));
    this.tools = caldavToolHost(this.api);
  }

  private info(r: Row): CalDavAccountInfo { return { id: r.id, name: r.name, user: r.user, server: r.server }; }
  private save() {
    if (!this.o.file) return;
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ accounts: this.rows }), { mode: 0o600 });
    renameSync(tmp, this.o.file);
  }

  accounts(): CalDavAccountInfo[] { return this.rows.map((r) => this.info(r)); }

  /** Anmeldung eines Kontos (für den Kontakte-Abgleich mit demselben Login, contacts-sync.ts). Nur im Server. */
  credentials(id: string): { server: string; user: string; password: string } | undefined {
    const r = this.rows.find((x) => x.id === id);
    const password = r ? this.vault.open(r.id, Buffer.from(r.sealed, "base64")) : undefined;
    return r && password !== undefined ? { server: r.server, user: r.user, password } : undefined;
  }

  /** Prüft die Anmeldung (Kalender lesen) und speichert erst dann. */
  async add(input: { name?: string | undefined; server: string; user: string; password: string }): Promise<{ account: CalDavAccountInfo; calendars: number }> {
    const server = input.server.trim().replace(/\/?$/, "/");
    if (!/^https:\/\//i.test(server) && !(this.o.allowHttp && /^http:\/\//i.test(server))) throw new CalDavError("The calendar server address must start with https://.", 400);
    const calendars = await new CalDavClient({ server, user: input.user, password: input.password }, this.fetch).calendars();
    const id = randomUUID();
    const row: Row = { id, name: input.name?.trim() || new URL(server).hostname.replace(/^caldav\./, ""), server, user: input.user, sealed: Buffer.from(this.vault.seal(id, input.password)).toString("base64") };
    this.rows = [...this.rows.filter((r) => !(r.server === server && r.user === input.user)), row];
    this.save();
    return { account: this.info(row), calendars: calendars.length };
  }

  /** Termine aller Kalender im Fenster, mit `ref` zum Ändern (für die Kalender-Ansicht der App). */
  async events(fromMs: number, toMs: number, zone?: string): Promise<{ calendars: Array<{ id: string; name: string; readOnly: boolean }>; events: CalendarEvent[] }> {
    const cals = await this.api.calendars();
    const events: CalendarEvent[] = [];
    for (const c of cals) {
      for (const obj of await this.api.objects(c.url, fromMs, toMs)) {
        const locked = c.readOnly || hasGuests(obj.ics) || isRecurring(obj.ics);
        for (const e of eventsInWindow(obj.ics, { fromMs, toMs, ...(zone ? { zone } : {}) })) events.push({ ...e, id: `caldav:${e.id}`, calendar: c.name, calendarID: c.url, ref: obj.url, ...(obj.etag ? { etag: obj.etag } : {}), ...(locked ? { locked: true } : {}) });
      }
    }
    return { calendars: cals.map((c) => ({ id: c.url, name: c.name, readOnly: c.readOnly })), events: events.sort((a, b) => a.startMs - b.startMs) };
  }

  remove(id: string): boolean {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => r.id !== id);
    if (this.rows.length === before) return false;
    this.save();
    return true;
  }
}

const accountInput = z.object({
  name: z.string().max(200).optional(),
  server: z.string().trim().min(8).max(500),
  user: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(1024),
});
const toolInput = z.object({ name: z.string().min(1).max(100), input: z.unknown().optional() });

function parse<T>(schema: z.ZodType<T>, body: Buffer): { ok: true; value: T } | { ok: false; message: string } {
  let raw: unknown;
  try { raw = JSON.parse(body.toString("utf8")); } catch { return { ok: false, message: "JSON body expected" }; }
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  const i = r.error.issues[0];
  return { ok: false, message: `${i?.path.join(".") || "body"}: ${i?.message ?? "invalid"}` };
}

export function registerCalDavRoutes(router: Router, accounts: CalDavAccounts) {
  router.add("GET", "/calendar/v1/accounts", async () => json({ accounts: accounts.accounts() }));
  router.add("POST", "/calendar/v1/accounts", async ({ body }) => {
    const parsed = parse(accountInput, body);
    if (!parsed.ok) return error(parsed.message, 400);
    try { return json(await accounts.add(parsed.value), 201); } catch (e) {
      return error(e instanceof CalDavError ? e.message : "The calendar server could not be reached.", e instanceof CalDavError && e.status === 400 ? 400 : 422);
    }
  });
  router.add("DELETE", "/calendar/v1/accounts/:id", async ({ params }) => (accounts.remove(params.id!) ? json({ ok: true }) : error("no such account", 404)));
  router.add("GET", "/calendar/v1/events", async ({ url }) => {
    const from = Number(url.searchParams.get("from")), to = Number(url.searchParams.get("to"));
    const zone = url.searchParams.get("zone") ?? undefined;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 100 * 86_400_000) return error("from and to (ms, at most 100 days)", 400);
    if (zone && !/^[A-Za-z_+\-/0-9]{1,64}$/.test(zone)) return error("zone", 400);
    try { return json(await accounts.events(from, to, zone)); } catch (e) { return error(e instanceof CalDavError ? e.message : "The calendar server could not be reached.", 502); }
  });
  router.add("POST", "/calendar/v1/tool", async ({ body }) => {
    const parsed = parse(toolInput, body);
    if (!parsed.ok) return error(parsed.message, 400);
    // Rückfragen (Einladen, Löschen) stellt die App vor dem Aufruf; hier kommt nur an, was der Mensch freigegeben hat.
    const r = await accounts.tools.call(parsed.value.name, (parsed.value.input ?? {}) as JSONValue);
    return json({ text: r.text, isError: r.isError === true });
  });
}
