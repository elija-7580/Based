// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender mit Schreibrecht (iCloud und andere CalDAV-Server) in der App. Konto und Passwort liegen beim
// Based-Server (`/calendar/v1/accounts`, verschlüsselt); Browser dürfen CalDAV nicht direkt. Die App kennt nur die
// Liste der Konten und gibt dem Chat die Werkzeuge `calendar_*`, die der Server ausführt.
//
// Google Calendar (Abnahme 22.12.2026) steht in derselben Liste (`auth: "google"`): der Server öffnet ihn mit seiner
// Google-Anmeldung über CalDAV. Die Ansicht liest und schreibt ihn wie jedes andere Konto; der Chat bekommt für ihn
// keine Werkzeuge (dafür sind Googles MCP-Server da, „Google Workspace tools“). Anmelden: ./googleCalendar.tsx.
//
// Nur die Daten, ohne Oberfläche: `calendarStore()` holt dieses Modul schon beim Start (Termine auf Home, Routinen
// „vor einem Termin“). Formular und Eintrag für Connections stehen in ./caldav.tsx; läge beides zusammen, lüde der
// Start das Verbinden-Formular und mit ihm den Chat-Code (e2e/beta-build.spec.ts: „laden keinen Chat- oder Agenten-Code“).
import { agendaWindow, CALENDAR_UNSURE, httpCalDavTools, markUnanswered, noReply, OpenOperations, withOperation, type CalDavAccountInfo, type CalDavProblem, type CalendarEvent } from "@based/brain/calendar";
import type { ToolHost } from "@based/brain";
import { mailStore, serverAccess } from "../mail/store.js";
import { knownCalendars, syncConfig } from "../shell/storage.js";
import { calendarStore, type CalendarState } from "./store.js";
import { rememberCalendars } from "./known.js";

type Server = { url: string; token: string };
type RemoteCalendar = CalendarState["writable"][number] & { account?: string };
interface State {
  syncing?: boolean;
  failed?: boolean; /** Warum die Liste der Konten fehlt: sie ist dann unbekannt, nicht leer. */ unread?: string | undefined; server?: Server | undefined; accounts: CalDavAccountInfo[]; loaded: boolean;
  /** Konten, deren Kalender der Server gerade nicht lesen kann, mit dem Grund (die anderen Konten zeigen ihre Termine). */
  problems: readonly CalDavProblem[];
  /** Latest successful agenda response. Older servers omit the account on calendars. */
  read?: { at: number; calendars: RemoteCalendar[]; /** Letzter gelungener Abruf je Konto, auch wenn es seither gestört ist. */ reached: Reached } | undefined;
}
const NONE: readonly CalDavProblem[] = [];
type Reached = Readonly<Record<string, number>>;
/** Ein Ausfall lässt den letzten Abruf stehen. Eine zurückgenommene Anmeldung entwertet ihn, auch für später (#840). */
const stillProven = (reached: Reached | undefined, problems: readonly CalDavProblem[]): Reached =>
  Object.fromEntries(Object.entries(reached ?? {}).filter(([id]) => !problems.some(p => p.account === id && p.signIn)));
/**
 * Gelesen ist ein Konto erst, wenn die Antwort einen Kalender nennt, der ihm gehört, und kein Problem dazu. Mehr gibt der
 * Vertrag nicht her (`events()` in apps/server/src/caldav.ts): Kalender stehen dort nur aus einem gelungenen Abruf oder
 * aus einem Speicher, den der Anbieter eben bestätigt hat. Kein Problem allein belegt nichts: ältere Server lassen ein
 * Konto, dessen Passwort sie nicht öffnen können, ohne jeden Hinweis weg, und ein Konto ohne Kalender sieht genauso aus.
 * Fehlt am Kalender das Konto (ältere Server), gilt er nur, wenn es ein einziges gibt.
 *
 * Wer diesmal nichts belegt, behält seinen letzten Zeitpunkt. Wechselt die Liste der Konten, fällt `read` als Ganzes weg.
 */
function reachedNow(state: State, calendars: readonly RemoteCalendar[], problems: readonly CalDavProblem[], at: number): Reached {
  const only = state.accounts.length === 1;
  const answered = state.accounts.filter(a => !problems.some(p => p.account === a.id)
    && calendars.some(c => c.account ? c.account === a.id : only));
  return { ...stillProven(state.read?.reached, problems), ...Object.fromEntries(answered.map(a => [a.id, at])) };
}
/** So bald wird nach einem Konto, das nur langsam antwortet, noch einmal gefragt – und höchstens so oft nacheinander. */
const READ_MS = 45_000;
const PENDING_MS = 3000, PENDING_TRIES = 12;
const problemsOf = (e: unknown): readonly CalDavProblem[] => {
  const list = (e as { problems?: unknown } | undefined)?.problems;
  return Array.isArray(list) ? list.filter((p): p is CalDavProblem => typeof p?.account === "string" && typeof p?.message === "string") : NONE;
};

const told = (text: string) => text.replace(/^Calendar failed: /, "");

class CalDavStore {
  private state: State = { accounts: [], loaded: false, problems: NONE };
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private access = new AbortController();
  private retireAccess() {
    this.access.abort();
    this.access = new AbortController();
  }
  /** Zählt die Abrufe der nächsten Tage: nur die Antwort auf den jüngsten gilt. */
  private round = 0;
  private loading: Promise<void> | undefined;
  /** Laufende Abfragen von Terminen: dieselbe Frage wird nicht zugleich zweimal gestellt (Kalender öffnen, nach dem Speichern). */
  private readonly asking = new Map<string, Promise<unknown>>();
  private late: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;

  getState = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(p: Partial<State>) { this.state = { ...this.state, ...p }; for (const fn of this.listeners) fn(); }

  private forgetAccounts() {
    this.operations = new OpenOperations();
    this.retireAccess();
    this.generation++;
    this.asking.clear();
    clearTimeout(this.late);
    this.late = undefined;
    knownCalendars.set([]);
    calendarStore().setWritable([], []);
    this.set({ accounts: [], read: undefined, problems: NONE, syncing: false, failed: true, loaded: true });
  }

  /** A different member can sign in to the same URL. Clear the old session before awaiting discovery. */
  sessionChanged() {
    const current = this.state.server, selected = syncConfig.get();
    if (current && selected?.url === current.url && selected.token === current.token) return;
    this.forgetAccounts();
    this.set({ server: undefined, loaded: false, unread: undefined });
    void this.load(true);
  }

  private operations = new OpenOperations();
  /** Etwas anlegen oder ändern: noch einmal gedrückt, bevor eine Antwort kam, ist es für den Server dieselbe Handlung. */
  private write<T>(path: string, body: object, check?: (r: T) => void): Promise<T> {
    return this.operations.run([this.state.server?.url, path, body], async (op) => { const r = await this.call<T>("POST", withOperation(path, op), body); check?.(r); return r; });
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { signal } = this.access;
    const server = this.state.server ?? (await serverAccess());
    signal.throwIfAborted();
    if (!server) throw new Error("Calendar writing needs a Based server (the Mac app or your own). Connect one under Settings → Sync.");
    // Lesen hat eine Frist: ein Server, der nie antwortet, hielte den Kalender sonst für immer im Laden. Schreiben nicht –
    // nach einem Abbruch wüsste niemand, ob der Termin angelegt ist.
    const lost = () => markUnanswered(new Error(method === "GET" ? "Your Based server could not be reached." : `Your Based server did not answer. ${path.startsWith("/calendar/v1/tool") ? CALENDAR_UNSURE : "Try again."}`));
    const res = await fetch(server.url.replace(/\/+$/, "") + path, { method, redirect: "error", cache: "no-store", ...(method === "GET" ? { signal: AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]) } : {}), headers: { Authorization: `Bearer ${server.token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }).catch(() => { throw lost(); });
    const data = (await res.json().catch(() => ({}))) as { error?: string; problems?: unknown } & T;
    signal.throwIfAborted();
    if (method !== "GET" && noReply(res.status, data)) throw lost();
    if (!res.ok) throw Object.assign(new Error(res.status === 404 && !data.error ? "Your Based server is too old for this. Update it and try again." : (data.error ?? `HTTP ${res.status}`)), { problems: data.problems, status: res.status });
    return data;
  }

  private events<T extends { problems?: CalDavProblem[] }>(fromMs: number, toMs: number, partial: boolean): Promise<T> {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // `partial`: ein langsames Konto hält die anderen nicht auf. Ältere Server kennen es nicht und warten wie bisher.
    const path = `/calendar/v1/events?from=${fromMs}&to=${toMs}&zone=${encodeURIComponent(zone)}${partial ? "&partial=1" : ""}`;
    const running = this.asking.get(path) as Promise<T> | undefined;
    if (running) return running;
    const generation = this.generation;
    // When every account is pending the server returns the same problem list with HTTP 502.
    const retryPending = (result: unknown) => {
      if (generation === this.generation && problemsOf(result).some(p => p.pending === true)) this.askAgain();
    };
    const asked = this.call<T>("GET", path).then((r) => {
      retryPending(r);
      return r;
    }, (e: unknown) => {
      retryPending(e);
      throw e;
    }).finally(() => { if (this.asking.get(path) === asked) this.asking.delete(path); });
    this.asking.set(path, asked);
    return asked;
  }

  /** Ein Konto wird am Server noch gelesen: gleich noch einmal fragen. Die Ansicht lädt ihren Zeitraum dann mit. */
  private askAgain() {
    if (this.late !== undefined || this.tries >= PENDING_TRIES) return;
    this.tries += 1;
    this.late = setTimeout(() => { this.late = undefined; void this.loadEvents(); }, PENDING_MS);
  }

  /** After the last automatic retry, a manual retry must be available instead of an endless spinner. */
  private agendaProblems(result: unknown): readonly CalDavProblem[] {
    const problems = problemsOf(result);
    if (this.late !== undefined || this.tries < PENDING_TRIES) return problems;
    return problems.map(p => p.pending === true ? { account: p.account, message: "The calendar server is taking too long. Try again." } : p);
  }

  /** Konten vom Server holen (einmal; `force` erneut). Ohne Server bleibt die Liste leer. */
  load(force = false): Promise<void> {
    if (this.loading && !force) return this.loading;
    const generation = ++this.generation;
    this.asking.clear();
    clearTimeout(this.late);
    this.late = undefined;
    this.tries = 0;
    this.loading = (async () => {
      this.set({ syncing: true });
      const server = await serverAccess().catch(() => undefined);
      if (generation !== this.generation) return;
      if (!server) {
        this.operations = new OpenOperations();
        this.retireAccess();
        if (this.state.server) knownCalendars.set([]);
        calendarStore().setWritable([], []);
        this.set({ server: undefined, accounts: [], loaded: true, syncing: false, failed: false, unread: undefined, problems: NONE, read: undefined });
        return;
      }
      if (server.url !== this.state.server?.url || server.token !== this.state.server?.token) {
        this.operations = new OpenOperations();
        this.retireAccess();
        calendarStore().setWritable([], []);
        // Ein anderer Server hat andere Kalender; beim Start ist es derselbe wie beim letzten Mal.
        if (this.state.server) knownCalendars.set([]);
        this.set({ server, accounts: [], loaded: false, failed: false, problems: NONE, read: undefined });
      }
      try {
        const { accounts } = await this.call<{ accounts: CalDavAccountInfo[] }>("GET", "/calendar/v1/accounts");
        if (generation !== this.generation) return;
        if (!Array.isArray(accounts)) throw new Error("Could not read your calendar accounts. Try again.");
        const changed = accounts.length !== this.state.accounts.length || accounts.some(a => !this.state.accounts.some(b =>
          a.id === b.id && a.user === b.user && a.server === b.server && a.mailbox === b.mailbox && a.auth === b.auth));
        if (changed) {
          this.retireAccess();
          if (this.state.accounts.length) knownCalendars.set([]);
          calendarStore().setWritable([], []);
        }
        this.set({ accounts, loaded: true, failed: false, unread: undefined, ...(changed ? { read: undefined, problems: NONE } : {}) });
      } catch (e) {
        // Ein älterer Server oder ein Zugang ohne Konten antwortet mit 4xx: dann gibt es hier keine.
        const { status = 0 } = e as { status?: number };
        if (generation !== this.generation) return;
        if (status === 401 || status === 403) this.forgetAccounts();
        this.set({ loaded: true, syncing: false, failed: true, unread: status >= 400 && status < 500 ? undefined : e instanceof Error ? e.message : String(e) });
        return;
      }
      await this.loadEvents();
    })();
    return this.loading;
  }

  /** Termine der nächsten Tage in die Kalender-Ansicht und auf Home legen (über calendarStore). */
  async loadEvents(): Promise<void> {
    const round = ++this.round;
    if (!this.state.accounts.length) { if (!this.state.failed) knownCalendars.set([]); calendarStore().setWritable([], []); if (this.state.problems.length || this.state.syncing || this.state.read) this.set({ problems: NONE, syncing: false, read: undefined }); return; }
    const generation = this.generation;
    const { fromMs, toMs } = agendaWindow(Date.now());
    this.set({ syncing: true });
    const old = () => generation !== this.generation || round !== this.round;
    try {
      const r = await this.events<{ calendars: RemoteCalendar[]; events: CalendarEvent[]; problems?: CalDavProblem[] }>(fromMs, toMs, true);
      if (old()) return;
      if (!Array.isArray(r.calendars) || !Array.isArray(r.events)) throw new Error("Could not refresh calendars.");
      const calendars = [...r.calendars].sort((a, b) => Number(a.readOnly) - Number(b.readOnly));
      const at = Date.now(), problems = this.agendaProblems(r);
      this.set({ failed: false, problems, read: { at, calendars, reached: reachedNow(this.state, calendars, problems, at) } });
      knownCalendars.set(rememberCalendars(knownCalendars.get(), calendars, this.state.problems.length > 0));
      calendarStore().setWritable(calendars, r.events);
    } catch (e) {
      if (old()) return;
      // Antwortet kein Konto, nennt der Server trotzdem je Konto den Grund. Termine eines Kontos, dessen Anmeldung
      // nicht mehr gilt, bleiben nicht stehen (sie ließen sich weder prüfen noch ändern).
      const { status } = e as { status?: number };
      if (status === 401 || status === 403) return this.forgetAccounts();
      const problems = this.agendaProblems(e);
      if (problems.length) calendarStore().setWritable([], []);
      const { read } = this.state;
      this.set({ failed: true, problems, ...(read ? { read: { ...read, reached: stillProven(read.reached, problems) } } : {}) });
    } finally {
      if (!old()) this.set({ syncing: false });
    }
  }

  /** Für `calendarStore().refresh()`: den Stand der nächsten Tage neu holen, auch ohne geöffneten Kalender. */
  refreshEvents(): Promise<void> {
    this.tries = 0;
    return this.state.loaded && !this.state.failed ? this.loadEvents() : this.load(this.state.loaded);
  }

  /**
   * Termine der verbundenen Konten in einem beliebigen Fenster (andere Wochen in der Kalender-Ansicht). `partial`: ohne
   * auf ein langsames Konto zu warten; seine Termine kommen mit dem nächsten `loadEvents`, das dann von selbst läuft.
   */
  async eventsBetween(fromMs: number, toMs: number, partial = false): Promise<CalendarEvent[]> {
    return (await this.rangeBetween(fromMs, toMs, partial)).events;
  }

  /** Wie `eventsBetween`, dazu die Konten, deren Termine in genau diesem Fenster fehlen (sonst gälte ihre Zeit als frei). */
  async rangeBetween(fromMs: number, toMs: number, partial = false): Promise<{ events: CalendarEvent[]; problems: readonly CalDavProblem[] }> {
    if (!this.state.accounts.length) return { events: [], problems: NONE };
    const generation = this.generation;
    const r = await this.events<{ events: CalendarEvent[]; problems?: CalDavProblem[] }>(fromMs, toMs, partial).catch((e: unknown) => {
      if (generation !== this.generation) throw new Error("Calendar accounts changed. Try again.");
      const status = (e as { status?: number })?.status;
      if (status === 401 || status === 403) this.forgetAccounts();
      throw e;
    });
    if (generation !== this.generation) throw new Error("Calendar accounts changed. Try again.");
    return { events: r.events, problems: problemsOf(r) };
  }

  /** Ein Werkzeug des Servers ausführen (Anlegen, Ändern, Löschen aus der Ansicht); danach neu laden. */
  async run(name: string, input: Record<string, string | boolean>): Promise<string> {
    // `view`: aus der Ansicht, von einem Menschen – der Server lässt dann auch Google Calendar zu (für Agenten nicht).
    // Was vorher oder währenddessen gefragt wurde, kennt die Änderung womöglich nicht: danach neu fragen statt mitlesen.
    // Weiß auch der Server nicht, ob der Anbieter schrieb, bleibt die Kennung: noch einmal angelegt ist es derselbe Termin.
    const { signal } = this.access;
    const r = await this.write<{ text: string; isError: boolean }>("/calendar/v1/tool", { name, input, view: true },
      (x) => { if (x?.isError === true && x.text?.includes(CALENDAR_UNSURE)) throw markUnanswered(new Error(told(x.text))); })
      .catch((e: unknown) => { if (!signal.aborted) void this.loadEvents().catch(() => undefined); throw e; }).finally(() => { if (!signal.aborted) this.asking.clear(); });
    signal.throwIfAborted();
    // Auch nach einem Fehler neu laden: wurde der Termin woanders geändert, steht danach die neue Fassung im Kalender.
    // Eine Antwort ohne klares „ging“ (abgeschnitten, fremde Seite eines Proxys) ist kein gespeicherter Termin.
    if (typeof r?.text !== "string" || typeof r.isError !== "boolean") {
      void this.loadEvents().catch(() => undefined);
      throw new Error("The server did not confirm the change. Check your calendar before you try again.");
    }
    if (r.isError) { void this.loadEvents().catch(() => undefined); throw new Error(told(r.text)); }
    await this.loadEvents();
    signal.throwIfAborted();
    return r.text;
  }

  async add(input: { name?: string; server: string; user: string; password: string }): Promise<{ account: CalDavAccountInfo; calendars: number; firstRead: "pending" | "failed" | "ready" }> {
    const { signal } = this.access;
    const r = await this.write<{ account: CalDavAccountInfo; calendars: number }>("/calendar/v1/accounts", input);
    signal.throwIfAborted();
    const session = this.state.server;
    await this.changed([...this.state.accounts.filter((a) => a.id !== r.account.id), r.account]);
    if (session !== this.state.server || !this.state.accounts.some(a => a.id === r.account.id))
      throw new Error("Calendar accounts changed. Check Connections before trying again.");
    const problem = this.state.problems.find(p => p.account === r.account.id);
    return { ...r, firstRead: problem?.pending ? "pending" : problem || this.state.failed || !this.state.read ? "failed" : "ready" };
  }

  async remove(id: string): Promise<void> {
    const { signal } = this.access;
    try {
      await this.call("DELETE", `/calendar/v1/accounts/${encodeURIComponent(id)}`);
    } catch (e) {
      // Google Calendar hängt an der Anmeldung des Postfachs: wurde das Postfach eben entfernt (eine Zeile, „Remove“
      // für beide), ist der Kalender schon mit weg.
      signal.throwIfAborted();
      const account = this.state.accounts.find((a) => a.id === id);
      if (account?.auth !== "google") throw e;
      const { accounts } = await this.call<{ accounts: CalDavAccountInfo[] }>("GET", "/calendar/v1/accounts");
      if (accounts.some((a) => a.id === id)) throw e;
    }
    signal.throwIfAborted();
    await this.changed(this.state.accounts.filter((a) => a.id !== id));
  }

  /** Andere Konten: was noch unterwegs ist, kennt sie nicht und darf nichts Getrenntes zurückbringen. */
  private changed(accounts: CalDavAccountInfo[]): Promise<void> {
    this.retireAccess();
    this.generation += 1;
    this.asking.clear();
    // Wurde die Liste noch geholt, ist sie hier nicht vollständig.
    if (!this.state.loaded) return this.load(true);
    clearTimeout(this.late);
    this.late = undefined;
    this.tries = 0;
    if (this.state.accounts.some(a => !accounts.includes(a))) {
      knownCalendars.set([]);
      calendarStore().setWritable([], []);
    }
    this.set({ accounts, read: undefined, problems: NONE, failed: false, syncing: true });
    return this.loadEvents();
  }

  /** Werkzeuge für den Chat – nur mit Server und mindestens einem Konto. */
  tools(): ToolHost | undefined {
    const { server, accounts } = this.state;
    // Google Calendar zählt hier nicht: der Server gibt ihn Chat und Agenten nicht (Googles MCP-Server sind der Weg).
    if (!server || !accounts.some(a => a.auth !== "google")) return undefined;
    const { signal } = this.access;
    return httpCalDavTools(server, { fetch: async (url, init) => {
      signal.throwIfAborted();
      const response = await fetch(url, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal });
      signal.throwIfAborted();
      if (response.status === 401 || response.status === 403) this.forgetAccounts();
      return response;
    } });
  }
}

let shared: CalDavStore | undefined;
export const caldavStore = (): CalDavStore => {
  if (!shared) {
    const store = shared = new CalDavStore();
    syncConfig.subscribe(() => store.sessionChanged());
    calendarStore().addSource(() => store.refreshEvents());
    void store.load();
    // Google Calendar hängt an der Anmeldung eines Postfachs: verschwindet das Postfach („Remove“ in Connections oder
    // Mail), ist am Server auch der Kalender weg – dann die Liste neu holen statt eine tote Zeile zu zeigen.
    const mail = mailStore();
    let seen = mail.getState().accounts;
    // Der Server kam erst nach dem ersten Laden dazu oder ist ein anderer (Anmeldung, lokaler Server läuft an): Mail
    // merkt das selbst, ohne diese Frage bliebe die Liste der Kalender bis zum Neustart leer. Je Adresse einmal.
    let asked: string | undefined;
    mail.subscribe(() => {
      const { accounts, availability } = mail.getState();
      const url = availability === "ready" ? mail.serverURL() : undefined;
      if (url && url !== asked) {
        asked = url;
        if (store.getState().loaded && store.getState().server?.url !== url) void store.load(true);
      }
      if (accounts === seen || availability !== "ready") return;
      seen = accounts;
      if (store.getState().accounts.some((a) => a.auth === "google" && a.mailbox && !accounts.some((m) => m.id === a.mailbox))) void store.load(true);
    });
  }
  return shared;
};
