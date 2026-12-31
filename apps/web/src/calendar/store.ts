// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender-Abos (Elija 11.12.2026: Google und iCloud zuerst). Jedes Abo ist eine geheime iCalendar-Adresse; sie liegt
// verschlüsselt am Based-Server für alle Geräte (connections/shared.ts) oder in diesem Browser (secrets.ts), nie im
// Workspace und nie im Sync.
// Geholt wird in der Mac-App direkt (Tauri-HTTP, kein CORS), im Browser über den eigenen Server
// (POST /local/calendar/fetch). Termine bleiben nur im Speicher, nichts davon wird gespeichert.
import { LOCAL_CALENDAR, agendaWindow, briefingCalendarWindow, calendarBriefing, calendarName, calendarToolHost, looksLikeICS, normalizeCalendarURL, openCalendar, type CalendarEvent, type ICSCalendar } from "@based/brain/calendar";
import type { ToolHost } from "@based/brain";
import { isTauri } from "../desktop.js";
import { localServer } from "../desktop/localServer.js";
import { sharedAccounts, SharedRequestError, type SharedAccountsClient } from "../connections/shared.js";
import { secretVault, syncConfig } from "../shell/storage.js";
import { reuse } from "../worker/reuse.js";

/** `paused` (Verbindungen-Seite): das Abo bleibt, wird aber nicht geholt und zeigt keine Termine. */
export interface CalendarLink { id: string; name: string; url: string; paused?: boolean }
/** Ein Abo am Based-Server: die Adresse kennt nur er. */
type SharedLink = { id: string; name: string; host: string; paused?: boolean; shared: true };
type AnyLink = CalendarLink | SharedLink;
export interface CalendarInfo {
  id: string;
  name: string;
  /** Wo der Kalender liegt („calendar.google.com“) – die Adresse selbst bleibt geheim. */
  host: string;
  /** Vom Nutzer angehalten. */
  paused?: boolean;
  /** Wo der Link liegt: am Based-Server für alle Geräte oder nur hier. Fehlt, wenn es dort nicht geht. */
  place?: "everywhere" | "device";
  /** Zuletzt geholt (ms) oder der Grund, warum nicht. */
  fetchedAt?: number;
  error?: string;
  events?: number;
}
export interface CalendarState {
  /** Die Abos sind aus der Ablage gelesen. */
  loaded: boolean;
  /** Die Ablage ließ sich nicht lesen: die Abos sind gerade unbekannt. */
  unreadable?: boolean;
  loading: boolean;
  calendars: CalendarInfo[];
  /** Termine aller Abos im Fenster der Startseite, nach Beginn. */
  events: CalendarEvent[];
  /** Kalender mit Schreibrecht (CalDAV über den Based-Server, calendar/caldav.tsx): Namen, die schreibbaren zuerst. */
  writable: Array<{ id: string; name: string; readOnly: boolean }>;
}

const SECRET = "calendars";
/** So lange gilt ein geholter Stand, bevor die Startseite neu holt. */
export const CALENDAR_MAX_AGE_MS = 10 * 60_000;
export const CALENDAR_RETRY_MS = 60_000;
export const CALENDAR_MAX = 12;

type Fetcher = (url: string) => Promise<string>;
type TestHook = { __based?: { calendarICS?: Fetcher } };

// Wie Mail und CalDAV (mail/store.ts `serverAccess`): der eingestellte Sync-Server zuerst, sonst der lokale.
async function serverAccess(): Promise<{ url: string; token: string } | undefined> {
  const sync = syncConfig.get();
  if (sync?.url) return sync;
  return localServer().syncConfig().catch(() => undefined);
}

/** Holer für .ics-Adressen oder der Grund, warum es hier nicht geht. */
export async function fetchICS(url: string, g: TestHook = globalThis as TestHook): Promise<string> {
  const hook = g.__based?.calendarICS;
  if (typeof hook === "function") return hook(url);
  if (isTauri()) {
    const http = await import("@tauri-apps/plugin-http");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await http.fetch(url, { method: "GET", headers: { Accept: "text/calendar, text/plain;q=0.8, */*;q=0.5" }, signal: ctrl.signal });
      if (!res.ok) throw new Error(res.status === 404 || res.status === 403 ? "The calendar was not found. Check that the link is the secret iCal address." : `The calendar could not be loaded (HTTP ${res.status}).`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }
  const server = await serverAccess();
  if (!server?.url) throw new Error("Calendars load in the Mac app, or in the browser once a Based server is connected (Settings → Sync & server).");
  const res = await fetch(`${server.url.replace(/\/+$/, "")}/local/calendar/fetch`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ url }), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(res.status === 404 ? "Your Based server is too old to load calendars. Update it and try again." : `The calendar could not be loaded: ${body.error ?? `HTTP ${res.status}`}.`);
  }
  return res.text();
}

const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return ""; } };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class CalendarStore {
  private links: CalendarLink[] = [];
  private state: CalendarState = { loaded: false, loading: false, calendars: [], events: [], writable: [] };
  private extra: CalendarEvent[] = [];
  private workspace: CalendarEvent[] = [];
  private workspaceKey = "";
  private remote: CalendarState["writable"] = [];

  setWorkspace(events: CalendarEvent[], writable: boolean) {
    const key = JSON.stringify([writable, events.map((e) => e.ref)]);
    if (key === this.workspaceKey) return;
    this.workspaceKey = key;
    this.workspace = events;
    this.publish({ writable: [...this.remote, { ...LOCAL_CALENDAR, readOnly: !writable }] });
  }
  private listeners = new Set<() => void>();
  private sources = new Set<() => Promise<void>>();
  private byCalendar = new Map<string, CalendarEvent[]>();
  /**
   * Zuletzt geholter Text je Abo (nur im Speicher), einmal zerlegt: für Fenster außerhalb der Startseite (Kalender,
   * Werkzeug der Agenten). Ein großes Abo bei jedem Blättern neu zu zerlegen hielt die Oberfläche an.
   */
  private texts = new Map<string, { text: string; ics: ICSCalendar }>();
  private status = new Map<string, { fetchedAt?: number; error?: string; events?: number }>();
  private loadOnce: Promise<void> | undefined;
  /** Die Ablage ließ sich nicht lesen: die Abos sind unbekannt, nicht leer. Bis sie lesbar ist, wird nichts geschrieben. */
  private unreadable = false;
  private running: Promise<void> | undefined;
  /** Der Teil von `running`, der die Abos selbst holt, ohne die weiteren Quellen. */
  private fetching: Promise<void> | undefined;
  private lastRefresh = 0;

  constructor(private readonly opts: { vault?: { getSecret(name: string): Promise<string | undefined>; setSecret(name: string, value: string | undefined): Promise<void> }; fetch?: Fetcher; now?: () => number; shared?: SharedAccountsClient } = {}) {
    let last = opts.shared?.getState();
    opts.shared?.subscribe(() => {
      const now = opts.shared!.getState(), before = last;
      last = now;
      if (JSON.stringify(now.calendars) === JSON.stringify(before?.calendars) && now.available === before?.available) return;
      const known = new Set(now.calendars.map((c) => c.id));
      for (const c of before?.calendars ?? []) if (!known.has(c.id) && !this.links.some((l) => l.id === c.id)) this.forget(c.id);
      this.publish();
      if (now.calendars.some((c) => !c.paused && !this.texts.has(c.id))) void this.refresh(true).catch(() => undefined);
    });
  }

  /** Abos dieses Geräts und die am Server; steht eines an beiden Stellen, gilt der Server. */
  private all(): AnyLink[] {
    const remote = (this.opts.shared?.getState().calendars ?? []).map((c): SharedLink => ({ id: c.id, name: c.name, host: c.host, ...(c.paused ? { paused: true } : {}), shared: true }));
    return [...this.links.filter((l) => !remote.some((r) => r.id === l.id)), ...remote];
  }
  private isShared(id: string) { return this.opts.shared?.getState().calendars.some((c) => c.id === id) === true; }
  private forget(id: string) { this.byCalendar.delete(id); this.texts.delete(id); this.status.delete(id); }

  /** Abos, die gerade laufen (nicht angehalten). */
  private active() { return this.all().filter((l) => !l.paused); }
  private vault() { return this.opts.vault ?? secretVault(); }
  private now() { return this.opts.now?.() ?? Date.now(); }
  private fetchICS(url: string) { return (this.opts.fetch ?? fetchICS)(url); }
  private fetchLink(link: AnyLink) { return "shared" in link ? this.opts.shared!.fetchCalendar(link.id) : this.fetchICS(link.url); }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getState = (): CalendarState => this.state;

  private publish(patch: Partial<CalendarState> = {}) {
    const offered = this.opts.shared?.getState().available === true;
    const calendars = this.all().map((l): CalendarInfo => ({ id: l.id, name: l.name, host: "shared" in l ? l.host : hostOf(l.url), ...("shared" in l ? { place: "everywhere" } : offered ? { place: "device" } : {}), ...(l.paused ? { paused: true } : {}), ...this.status.get(l.id) }));
    const range = agendaWindow(this.now());
    const events = [...this.active().flatMap((l) => this.byCalendar.get(l.id) ?? []), ...this.extra, ...this.workspace.filter((e) => e.startMs < range.toMs && e.endMs > range.fromMs)].sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
    // Beim Start melden sich Abos, Konten und Workspace nacheinander, meist mit demselben Stand: Gleiches behält seine
    // Objekte, und ein ganz gleicher Stand meldet nichts.
    const next = reuse(this.state, { ...this.state, ...patch, calendars, events });
    if (next === this.state) return;
    this.state = next;
    for (const fn of this.listeners) fn();
  }

  /**
   * Weitere Quelle, die `refresh` mitholt (CalDAV, calendar/caldav.tsx). Ohne das sah eine Routine „vor einem Termin“
   * einen Termin, der woanders angelegt oder verschoben wurde, erst nach dem Öffnen des Kalenders.
   */
  addSource(refresh: () => Promise<void>): void { this.sources.add(refresh); }

  /** Termine der Kalender mit Schreibrecht (von calendar/caldav.tsx) zu den Abos legen. */
  setWritable(calendars: CalendarState["writable"], events: CalendarEvent[]): void {
    this.extra = events;
    this.remote = calendars;
    this.publish({ writable: [...calendars, ...this.state.writable.filter((c) => c.id === LOCAL_CALENDAR.id)] });
  }

  /** Abos aus der verschlüsselten Ablage lesen (einmal). */
  load(): Promise<void> {
    return (this.loadOnce ??= (async () => {
      let raw: string | undefined;
      try {
        raw = await this.vault().getSecret(SECRET);
        this.unreadable = false;
      } catch {
        // Ein leerer Stand überschriebe beim nächsten Speichern alle Abos: beim nächsten Aufruf noch einmal lesen.
        this.unreadable = true;
        this.loadOnce = undefined;
        this.publish({ loaded: true, unreadable: true });
        return;
      }
      try {
        const list = raw ? (JSON.parse(raw) as unknown) : [];
        if (Array.isArray(list)) this.links = list.filter((l): l is CalendarLink => typeof l?.id === "string" && typeof l?.name === "string" && typeof l?.url === "string").map((l) => ({ id: l.id, name: l.name, url: l.url, ...(l.paused === true ? { paused: true as const } : {}) })).slice(0, CALENDAR_MAX);
      } catch {
        this.links = []; // Inhalt beschädigt: wie ohne Abos
      }
      this.publish({ loaded: true, unreadable: false });
    })());
  }

  /** Vor jeder Änderung an den Abos: sie müssen gelesen sein. */
  private async loadToChange(): Promise<void> {
    await this.load();
    if (this.unreadable) throw new Error("Your saved calendars could not be read. Nothing was changed. Try again.");
  }

  /** Eine Änderung nach der anderen: jede rechnet mit dem Stand, den die vorige gespeichert hat. */
  private changing: Promise<unknown> = Promise.resolve();
  private inOrder<T>(change: () => Promise<T>): Promise<T> {
    const done = this.changing.then(change);
    this.changing = done.catch(() => undefined);
    return done;
  }
  /** Erst was gespeichert ist, gilt: nach einem Fehler steht die Liste da wie vorher. */
  private async save(links: CalendarLink[]) {
    await this.vault().setSecret(SECRET, links.length ? JSON.stringify(links) : undefined);
    this.links = links;
  }

  private read(link: AnyLink, text: string, window = agendaWindow(this.now())): CalendarEvent[] {
    const known = this.texts.get(link.id);
    const ics = known?.text === text ? known.ics : openCalendar(text);
    this.texts.set(link.id, { text, ics });
    return ics.events(window).map((e) => ({ ...e, id: `${link.id}:${e.id}`, calendar: link.name, calendarID: link.id }));
  }

  /** Termine aller Abos in einem beliebigen Fenster (holt vorher neu, wenn der Stand alt ist). */
  async eventsBetween(fromMs: number, toMs: number): Promise<CalendarEvent[]> {
    // Nur auf die Abos warten: ein langsames CalDAV-Konto (`addSource`) hat hier nichts beizutragen.
    void this.refresh().catch(() => undefined);
    await this.fetching;
    return [...this.workspace.filter((e) => e.endMs > fromMs && e.startMs < toMs), ...this.active().flatMap((l) => {
      const ics = this.texts.get(l.id)?.ics;
      return ics ? ics.events({ fromMs, toMs }).map((e) => ({ ...e, id: `${l.id}:${e.id}`, calendar: l.name, calendarID: l.id })) : [];
    })].sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
  }

  /** Active links only. The workspace is read in its worker. Never expose the owner's writable calendar cache to an agent. */
  async briefing(nowMs: number, zone?: string) {
    await this.load();
    await this.fetching;
    const range = briefingCalendarWindow(nowMs, zone);
    const sources = await Promise.all(this.active().map(async link => {
      const { id, name } = link;
      try {
        const status = this.status.get(id);
        const cached = this.texts.get(id);
        const fresh = status?.fetchedAt !== undefined && nowMs - status.fetchedAt < CALENDAR_MAX_AGE_MS;
        if (status?.error && nowMs - this.lastRefresh < CALENDAR_MAX_AGE_MS) throw new Error();
        const text = cached && fresh && !status?.error ? undefined : await this.fetchLink(link);
        const current = this.active().find(l => l.id === id);
        if (!current || ("shared" in current) !== ("shared" in link)) throw new Error();
        const ics = text === undefined ? cached?.ics : looksLikeICS(text) ? openCalendar(text) : undefined;
        const events = ics?.events({ ...range, ...(zone ? { zone } : {}) }).map(e => ({ ...e, id: id + ":" + e.id }));
        return calendarBriefing(id, name, events, nowMs, zone, text === undefined ? status?.fetchedAt : nowMs);
      } catch {
        return calendarBriefing(id, name, undefined, nowMs, zone);
      }
    }));
    if (this.unreadable) sources.push(calendarBriefing("device", "Saved calendars", undefined, nowMs, zone));
    if (this.remote.length) sources.push(calendarBriefing("remote", "Other calendars · check calendar_find", undefined, nowMs, zone));
    return sources;
  }

  /** Werkzeug `calendar_events` für Chat und Agenten – nur, wenn ein Kalender verbunden ist. */
  tools(): ToolHost | undefined {
    if (!this.active().length && !this.workspace.length) return undefined;
    return calendarToolHost({
      calendars: async () => {
        await this.load();
        return [...this.active().map(l => l.name), ...(this.workspace.length ? [LOCAL_CALENDAR.name] : [])];
      },
      events: async (from, to) => {
        const events = await this.eventsBetween(from, to);
        // Keep the last good copy on screen, but do not use stale events for availability decisions.
        const missing = this.active().filter(l => this.status.get(l.id)?.error !== undefined || !this.texts.has(l.id));
        const ids = new Set(missing.map(l => l.id));
        const unavailable = missing.map(l => l.name);
        if (this.unreadable) unavailable.push("Saved calendars on this device");
        return { events: events.filter(e => !e.calendarID || !ids.has(e.calendarID)), unavailable };
      },
    }, () => this.now());
  }

  /** Abo anlegen: die Adresse wird einmal geholt und geprüft, erst dann gespeichert. */
  async add(input: { name?: string; url: string; everywhere?: boolean }): Promise<CalendarInfo> {
    await this.loadToChange();
    const norm = normalizeCalendarURL(input.url);
    if ("problem" in norm) throw new Error(norm.problem);
    const check = () => {
      if (this.all().length >= CALENDAR_MAX) throw new Error(`You can connect up to ${CALENDAR_MAX} calendars.`);
      if (this.links.some((l) => l.url === norm.url)) throw new Error("That calendar is already connected.");
    };
    check();
    const text = await this.fetchICS(norm.url);
    if (!looksLikeICS(text)) throw new Error("That link did not return a calendar. In Google Calendar use “Secret address in iCal format”, in iCloud the public calendar link.");
    const name = (input.name?.trim() || calendarName(text) || hostOf(norm.url) || "Calendar").slice(0, 80);
    const link: CalendarLink = { id: crypto.randomUUID(), name, url: norm.url };
    if (input.everywhere && this.opts.shared?.canShare()) await this.opts.shared.putCalendar(link.id, { name, url: norm.url });
    else await this.inOrder(async () => { check(); await this.save([...this.links, link]); });
    const events = this.read(link, text);
    this.byCalendar.set(link.id, events);
    this.status.set(link.id, { fetchedAt: this.now(), events: events.length });
    this.publish();
    return this.state.calendars.find((c) => c.id === link.id)!;
  }

  /** Darf ein Link von hier aus auf allen Geräten gelten? */
  canShare(): boolean { return this.opts.shared?.canShare() === true; }

  /** Einen Link dieses Geräts an den Based-Server geben; danach liegt er nur noch dort. */
  async share(id: string): Promise<void> {
    await this.loadToChange();
    const link = this.links.find((l) => l.id === id);
    if (!link || !this.opts.shared) return;
    let kept = true;
    try { await this.opts.shared.putCalendar(link.id, { name: link.name, url: link.url, ...(link.paused ? { paused: true } : {}) }); }
    catch (e) {
      // Schon von einem anderen Gerät abgelegt: dann reicht der dortige.
      if (!(e instanceof SharedRequestError) || e.status !== 409) throw e;
      kept = false;
    }
    await this.inOrder(() => this.save(this.links.filter((l) => l.id !== id)));
    if (!kept) this.forget(id);
    this.publish();
  }

  async remove(id: string): Promise<void> {
    await this.loadToChange();
    if (this.isShared(id)) await this.opts.shared!.removeCalendar(id);
    await this.inOrder(() => this.save(this.links.filter((l) => l.id !== id)));
    this.forget(id);
    this.publish();
  }

  /** Anhalten oder fortsetzen. Angehalten: keine Termine, kein Abruf; die Adresse bleibt gespeichert. */
  async setPaused(id: string, paused: boolean): Promise<void> {
    await this.loadToChange();
    const link = this.all().find((l) => l.id === id);
    if (!link || Boolean(link.paused) === paused) return;
    if ("shared" in link) await this.opts.shared!.putCalendar(id, { name: link.name, paused });
    else await this.inOrder(() => this.save(this.links.map((l) => {
      if (l.id !== id) return l;
      const { paused: _was, ...rest } = l;
      return paused ? { ...rest, paused: true } : rest;
    })));
    if (paused) {
      this.forget(id);
      this.publish();
    } else {
      this.publish();
      await this.refresh(true);
    }
  }

  /** Alle Abos neu holen. Ohne `force` nur, wenn der Stand älter als zehn Minuten ist. */
  refresh(force = false): Promise<void> {
    if (this.running) return this.running;
    let others: Promise<unknown> | undefined;
    this.fetching = (async () => {
      await this.load();
      if (!this.active().length && !this.sources.size) return;
      if (!force && this.now() - this.lastRefresh < CALENDAR_MAX_AGE_MS) return;
      this.lastRefresh = this.now();
      // Eine Quelle, die scheitert, meldet das selbst (calendar/caldav.tsx: „Could not refresh calendars“).
      others = Promise.all([...this.sources].map((source) => source().catch(() => undefined)));
      if (!this.active().length) return;
      this.publish({ loading: true });
      let failed = false;
      await Promise.all(this.active().map(async (link) => {
        try {
          const text = await this.fetchLink(link);
          if (!looksLikeICS(text)) throw new Error("The link no longer returns a calendar.");
          const events = this.read(link, text);
          this.byCalendar.set(link.id, events);
          this.status.set(link.id, { fetchedAt: this.now(), events: events.length });
        } catch (e) {
          // Der letzte gute Stand bleibt stehen; der Grund steht in den Einstellungen.
          this.status.set(link.id, { ...this.status.get(link.id), error: message(e) });
          failed = true;
        }
      }));
      // Nach einem Fehler (offline, Server noch nicht bereit) schon nach einer Minute wieder versuchen.
      if (failed) this.lastRefresh = this.now() - CALENDAR_MAX_AGE_MS + CALENDAR_RETRY_MS;
      this.publish({ loading: false });
    })();
    this.running = this.fetching.then(async () => { await others; }).finally(() => { this.running = undefined; });
    return this.running;
  }
}

let shared: CalendarStore | undefined;
export const calendarStore = (): CalendarStore => {
  if (!shared) {
    shared = new CalendarStore({ shared: sharedAccounts() });
    // Die Kalender mit Schreibrecht (CalDAV) melden sich hier selbst an (`addSource`). Ohne diesen Anstoß geschah das
    // erst beim Öffnen des Kalenders: bis dahin fehlten ihre Termine auf Home und für Routinen „vor einem Termin“.
    void import("./caldavStore.js").then((m) => { m.caldavStore(); }, () => undefined);
  }
  return shared;
};
