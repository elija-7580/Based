// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender mit Schreibrecht (CalDAV: iCloud, Fastmail, Nextcloud …) am Server. Konten liegen in
// `<db>.caldav.json`, Passwörter darin mit AES-256-GCM versiegelt (Schlüssel `<db>.caldav.key`, wie bei Mail).
// Browser dürfen CalDAV-Server nicht direkt ansprechen, also laufen die Werkzeuge hier: für Läufe auf dem Server direkt,
// für den Chat der App über POST /calendar/v1/tool.
//
// Google Calendar (Abnahme 22.12.2026) hat hier kein eigenes Konto und kein Passwort: gehört der Kalender zur
// Google-Anmeldung eines Gmail-Postfachs (mail/service.ts `gmailCalendars`), steht er als Konto in der Liste und geht
// über denselben Weg – CalDAV mit OAuth-Bearer statt Basic. In `<db>.caldav.json` steht davon nichts. Die Ansicht der
// App liest und schreibt ihn (`view: true` an /calendar/v1/tool); die Werkzeuge für Agenten und MCP-Clients sehen ihn
// nicht: Googles Bedingungen für KI-Agenten lassen dafür nur Googles eigene MCP-Server zu (docs/connections.md).
//
// Routen (nur Besitzer): GET/POST /calendar/v1/accounts, DELETE /calendar/v1/accounts/:id, POST /calendar/v1/tool.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { briefingCalendarWindow, calendarBriefing, CALENDAR_UNSURE, CalDavCache, CalDavClient, CalDavError, caldavApiOf, googleCalDavClient, googleCalDavServer, type CalendarEvent, caldavToolHost, type CalDavToolHost, type CalDavAccountInfo, type CalDavFetch, type CalDavProblem } from "@based/brain/calendar";
import type { JSONValue } from "@based/core";
import { MailVault } from "./mail/store.js";
import { error, json, type Router } from "./router.js";

interface Row { id: string; name: string; server: string; user: string; sealed: string }

/** Ein Google-Konto, dessen Anmeldung am Server den Kalender einschließt; `token` erneuert selbst. */
export interface GoogleCalendarLogin { id: string; mailbox: string; user: string; token(fresh?: boolean): Promise<string>; /** Based nutzt den Kalender dieser Anmeldung nicht mehr. */ remove(): void }

export interface CalDavAccountsOptions {
  /** Google Calendar über die Google-Anmeldung des Servers (kein Eintrag in der Datei der Konten). */
  google?: (() => GoogleCalendarLogin[]) | undefined;
  /** Datei der Konten; ohne: nur im Speicher. */
  file?: string | undefined;
  keyFile?: string | undefined;
  fetch?: CalDavFetch | undefined;
  /** Nur Tests: http:// erlauben. */
  allowHttp?: boolean | undefined;
  /** Nur Tests: so lange warten die anderen Konten auf ein langsames. */
  graceMs?: number | undefined;
}

export function caldavFiles(db: string | undefined): { file?: string; keyFile?: string } {
  if (db === undefined || db === ":memory:") return {};
  return { file: db.replace(/(\.sqlite)?$/, ".caldav.json"), keyFile: db.replace(/(\.sqlite)?$/, ".caldav.key") };
}

/** Mehr liest der Server von einer Antwort nicht (ein Fenster mit einigen tausend Terminen braucht wenige MB). */
const MAX_ANSWER = 64 << 20;
export async function limitedText(res: Response, max = MAX_ANSWER): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const c of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    if ((size += c.byteLength) > max) throw new CalDavError("The server's answer is too large.", 502);
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "");
}

const nodeFetch: CalDavFetch = async (url, init) => {
  const res = await fetch(url, { ...init, redirect: "follow", signal: AbortSignal.timeout(30_000) });
  return { status: res.status, headers: res.headers, text: () => limitedText(res) };
};

const UNOPENED = "Your server can’t open this sign-in anymore. Connect the calendar again.";

export class CalDavAccounts {
  private rows: Row[] = [];
  private readonly vault: MailVault;
  private readonly fetch: CalDavFetch;
  /** Gelesene Kalender (nur im Speicher), gemeinsam für Ansicht und Agenten: wer schreibt, verwirft sie für beide. */
  private readonly cache: CalDavCache;
  /** Alle Konten, auch Google: für die Ansicht der App (Termine, Anlegen, Ändern, Löschen) und freie Zeiten. */
  readonly api;
  /** Werkzeuge für Agenten und MCP-Clients: nur Konten mit Passwort (Google Calendar geht dort über Googles MCP-Server). */
  readonly tools: CalDavToolHost;
  private readonly agentApi;
  /** Dieselben Werkzeuge für die Kalender-Ansicht der App, mit Google Calendar. */
  readonly viewTools: CalDavToolHost;

  constructor(private readonly o: CalDavAccountsOptions = {}) {
    this.vault = new MailVault(o.keyFile);
    this.fetch = o.fetch ?? nodeFetch;
    this.cache = new CalDavCache(o.graceMs === undefined ? {} : { graceMs: o.graceMs });
    if (o.file && existsSync(o.file)) {
      try { this.rows = (JSON.parse(readFileSync(o.file, "utf8")) as { accounts?: Row[] }).accounts ?? []; } catch { this.rows = []; }
    }
    const stored = () => this.rows.flatMap((r) => {
      const password = this.vault.open(r.id, Buffer.from(r.sealed, "base64"));
      return password === undefined ? [] : [{ info: this.info(r), client: new CalDavClient({ server: r.server, user: r.user, password }, this.fetch) }];
    });
    this.api = caldavApiOf(async () => [...stored(), ...this.google().map((g) => ({ info: this.googleInfo(g), client: googleCalDavClient(g.user, g.token, this.fetch) }))], { cache: this.cache });
    this.viewTools = caldavToolHost(this.api);
    this.agentApi = caldavApiOf(async () => stored(), { cache: this.cache });
    this.tools = caldavToolHost(this.agentApi);
  }

  /** Exactly the account set of calendar_find. Never use the owner's view API for an agent. */
  async briefing(nowMs: number, zone?: string) {
    const range = briefingCalendarWindow(nowMs, zone);
    const parts = await this.agentApi.window(range.fromMs, range.toMs, { partial: true });
    return this.accounts().map(({ id, name }) => {
      const part = parts.find(p => p.info.id === id);
      const missing = () => calendarBriefing(id, name, undefined, nowMs, zone);
      if (!part || part.pending || part.error !== undefined || !part.calendars.length) return missing();
      try {
        const events = part.calendars.flatMap(({ files }) => files.flatMap(file =>
          file.ics.events({ ...range, ...(zone ? { zone } : {}) }).map(e => ({ ...e, id: "caldav:" + e.id }))));
        return calendarBriefing(id, name, events, nowMs, zone);
      } catch { return missing(); }
    });
  }

  private google(): GoogleCalendarLogin[] { try { return this.o.google?.() ?? []; } catch { return []; } }
  private googleInfo(g: GoogleCalendarLogin): CalDavAccountInfo { return { id: g.id, name: "Google Calendar", user: g.user, server: googleCalDavServer(g.user), auth: "google", mailbox: g.mailbox }; }

  private info(r: Row): CalDavAccountInfo { return { id: r.id, name: r.name, user: r.user, server: r.server }; }
  private save() {
    if (!this.o.file) return;
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ accounts: this.rows }), { mode: 0o600 });
    renameSync(tmp, this.o.file);
  }

  /** Konten mit eigenem Passwort (die Datei der Konten): für den Kontakte-Abgleich und die Werkzeuge der Agenten. */
  accounts(): CalDavAccountInfo[] { return this.rows.map((r) => this.info(r)); }
  /** Alles, was die Kalender-Ansicht zeigt: die Konten mit Passwort und Google Calendar aus der Google-Anmeldung. */
  listed(): CalDavAccountInfo[] { return [...this.accounts(), ...this.google().map((g) => this.googleInfo(g))]; }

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
    // Neues Passwort für dieselbe Anmeldung: die Kennung bleibt, daran hängt der Abgleich der Kontakte.
    const id = this.rows.find((r) => r.server === server && r.user === input.user)?.id ?? randomUUID();
    const row: Row = { id, name: input.name?.trim() || new URL(server).hostname.replace(/^caldav\./, ""), server, user: input.user, sealed: Buffer.from(this.vault.seal(id, input.password)).toString("base64") };
    this.rows = [...this.rows.filter((r) => !(r.server === server && r.user === input.user)), row];
    this.save();
    this.cache.forget(id);
    return { account: this.info(row), calendars: calendars.length };
  }

  /**
   * Termine aller Kalender im Fenster, mit `ref` zum Ändern (für die Kalender-Ansicht der App). Ein Konto, das gerade
   * nicht zu lesen ist, hält die anderen nicht auf: es steht mit seinem Grund in `problems`. `strict` (freie Zeiten
   * einer Buchung): dann ist jedes fehlende Konto ein Fehler, sonst gälte belegte Zeit als frei, und alles kommt frisch
   * vom Server. `partial`: ein langsames Konto steht nach kurzer Zeit mit `pending` in `problems`; ein zweiter Aufruf
   * bekommt seine Termine, sobald sie da sind (caldav-cache.ts).
   *
   * Jedes Konto aus `listed()` steht in der Antwort: mit seinen Kalendern oder mit einem Problem. Lässt sich sein Passwort
   * hier nicht öffnen (Schlüsseldatei fehlt oder ist eine andere), fragt `window` es gar nicht erst; ohne Hinweis sähe
   * es in der App aus wie gelesen (#840).
   */
  async events(fromMs: number, toMs: number, zone?: string, opts: { strict?: boolean; partial?: boolean } = {}): Promise<{ calendars: Array<{ id: string; account?: string; name: string; readOnly: boolean }>; events: CalendarEvent[]; problems?: CalDavProblem[] }> {
    const listed = this.listed(), read = await this.api.window(fromMs, toMs, opts);
    const unopened = listed.filter((a) => !read.some((r) => r.info.id === a.id)).map((a): CalDavProblem => ({ account: a.id, message: UNOPENED }));
    if (opts.strict && unopened.length) throw new CalDavError(UNOPENED, 503);
    const parts = read.map((account) => {
      const found: CalendarEvent[] = [];
      if (account.pending) {
        const problem: CalDavProblem = { account: account.info.id, message: "This calendar server is slow to answer. Its events appear as soon as they arrive.", pending: true };
        return { calendars: [], events: [], problem };
      }
      try {
        if (account.error !== undefined) throw account.error;
        for (const { calendar: c, files } of account.calendars) {
          for (const file of files) {
            const locked = c.readOnly || file.fixed;
            for (const e of file.ics.events({ fromMs, toMs, ...(zone ? { zone } : {}) })) found.push({ ...e, id: `caldav:${e.id}`, calendar: c.name, calendarID: c.url, ref: file.url, ...(file.etag ? { etag: file.etag } : {}), ...(locked ? { locked: true } : {}) });
          }
        }
      } catch (e) {
        if (opts.strict) throw e;
        const problem: CalDavProblem = { account: account.info.id, message: e instanceof CalDavError ? e.message : "The calendar server could not be reached.", ...(account.info.auth === "google" && e instanceof CalDavError && e.status === 401 ? { signIn: true as const } : {}) };
        return { calendars: [], events: [], problem };
      }
      return { calendars: account.calendars.map(({ calendar: c }) => ({ id: c.url, account: account.info.id, name: c.name, readOnly: c.readOnly })), events: found };
    });
    const problems = [...parts.flatMap((p) => (p.problem ? [p.problem] : [])), ...unopened];
    return { calendars: parts.flatMap((p) => p.calendars), events: parts.flatMap((p) => p.events).sort((a, b) => a.startMs - b.startMs), ...(problems.length ? { problems } : {}) };
  }

  remove(id: string): boolean {
    const google = this.google().find((g) => g.id === id);
    if (google) { google.remove(); this.cache.forget(id); return true; }
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => r.id !== id);
    if (this.rows.length === before) return false;
    this.cache.forget(id);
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
// `view`: der Aufruf kommt aus der Kalender-Ansicht (ein Mensch hat geklickt), nicht aus Chat oder Lauf.
const toolInput = z.object({ name: z.string().min(1).max(100), input: z.unknown().optional(), view: z.boolean().optional() });

function parse<T>(schema: z.ZodType<T>, body: Buffer): { ok: true; value: T } | { ok: false; message: string } {
  let raw: unknown;
  try { raw = JSON.parse(body.toString("utf8")); } catch { return { ok: false, message: "JSON body expected" }; }
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  const i = r.error.issues[0];
  return { ok: false, message: `${i?.path.join(".") || "body"}: ${i?.message ?? "invalid"}` };
}

export function registerCalDavRoutes(router: Router, accounts: CalDavAccounts) {
  router.add("GET", "/calendar/v1/accounts", async () => json({ accounts: accounts.listed() }));
  router.add("POST", "/calendar/v1/accounts", async ({ body }) => {
    const parsed = parse(accountInput, body);
    if (!parsed.ok) return error(parsed.message, 400);
    try { return json(await accounts.add(parsed.value), 201); } catch (e) {
      return error(e instanceof CalDavError ? e.message : "The calendar server could not be reached.", e instanceof CalDavError && e.status === 400 ? 400 : 422);
    }
  }, { once: { unsure: "The calendar may already be connected. Check Connections before you try again.", again: true } });
  router.add("DELETE", "/calendar/v1/accounts/:id", async ({ params }) => (accounts.remove(params.id!) ? json({ ok: true }) : error("no such account", 404)));
  router.add("GET", "/calendar/v1/events", async ({ url }) => {
    const from = Number(url.searchParams.get("from")), to = Number(url.searchParams.get("to"));
    const zone = url.searchParams.get("zone") ?? undefined;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 100 * 86_400_000) return error("from and to (ms, at most 100 days)", 400);
    if (zone && !/^[A-Za-z_+\-/0-9]{1,64}$/.test(zone)) return error("zone", 400);
    try {
      const result = await accounts.events(from, to, zone, url.searchParams.get("partial") === "1" ? { partial: true } : {});
      // Antwortet kein Konto, bleibt es wie bisher ein Fehler (mit den Gründen je Konto); sonst stehen die Gründe dabei.
      const all = accounts.listed().length;
      return result.problems && result.problems.length >= all ? json({ error: result.problems[0]!.message, problems: result.problems }, 502) : json(result);
    } catch (e) { return error(e instanceof CalDavError ? e.message : "The calendar server could not be reached.", 502); }
  });
  // Was die Freigabekarte zeigt (Titel, Zeit, Gäste), vor der Frage. Ändert nichts.
  router.add("POST", "/calendar/v1/settle", async ({ body }) => {
    const parsed = parse(toolInput, body);
    if (!parsed.ok) return error(parsed.message, 400);
    const input = (parsed.value.input ?? {}) as JSONValue;
    try {
      return json({ input: await accounts.tools.settle?.(parsed.value.name, input) ?? input });
    } catch (e) { return error(e instanceof Error ? e.message : "The event could not be read.", 409); }
  });
  router.add("POST", "/calendar/v1/tool", async ({ body, url, once }) => {
    const parsed = parse(toolInput, body);
    if (!parsed.ok) return error(parsed.message, 400);
    // Rückfragen (Einladen, Löschen) stellt die App vor dem Aufruf; hier kommt nur an, was der Mensch freigegeben hat.
    const r = await (parsed.value.view ? accounts.viewTools : accounts.tools).call(parsed.value.name, (parsed.value.input ?? {}) as JSONValue, undefined, once ? url.searchParams.get("op")! : undefined);
    // Jedes Werkzeug erkennt selbst, was schon im Kalender steht (caldav-tool.ts): nach einem Fehler darf es noch einmal laufen.
    return { status: 200, json: { text: r.text, isError: r.isError === true }, undone: r.isError === true };
  }, { once: { unsure: CALENDAR_UNSURE, again: true, done: () => json({ text: "Done. The calendar is up to date.", isError: false }) } });
}
