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
import { agendaWindow, CALDAV_PRESETS, httpCalDavTools, type CalDavAccountInfo, type CalDavProblem, type CalendarEvent } from "@based/brain/calendar";
import type { ToolHost } from "@based/brain";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { routeToHash } from "../shell/router.js";
import { serverLabel, serverPlace } from "../connections/model.js";
import { ConnectionForm } from "../connections/builtin.js";
import type { ConnectionItem, ConnectionOffer, ConnectionSource } from "../connections/sources.js";
import { mailStore, serverAccess } from "../mail/store.js";
import { addGoogleCalendar, GoogleCalendarForm } from "./googleCalendar.js";
import { calendarStore, type CalendarState } from "./store.js";

type Server = { url: string; token: string };
interface State {
  failed?: boolean; server?: Server | undefined; accounts: CalDavAccountInfo[]; loaded: boolean;
  /** Konten, deren Kalender der Server gerade nicht lesen kann, mit dem Grund (die anderen Konten zeigen ihre Termine). */
  problems: readonly CalDavProblem[];
}
const NONE: readonly CalDavProblem[] = [];
const problemsOf = (e: unknown): readonly CalDavProblem[] => {
  const list = (e as { problems?: unknown } | undefined)?.problems;
  return Array.isArray(list) ? list.filter((p): p is CalDavProblem => typeof p?.account === "string" && typeof p?.message === "string") : NONE;
};

class CalDavStore {
  private state: State = { accounts: [], loaded: false, problems: NONE };
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private loading: Promise<void> | undefined;

  getState = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(p: Partial<State>) { this.state = { ...this.state, ...p }; for (const fn of this.listeners) fn(); }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const server = this.state.server ?? (await serverAccess());
    if (!server) throw new Error("Calendar writing needs a Based server (the Mac app or your own). Connect one under Settings → Sync.");
    const res = await fetch(server.url.replace(/\/+$/, "") + path, { method, headers: { Authorization: `Bearer ${server.token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const data = (await res.json().catch(() => ({}))) as { error?: string; problems?: unknown } & T;
    if (!res.ok) throw Object.assign(new Error(res.status === 404 && !data.error ? "Your Based server is too old for this. Update it and try again." : (data.error ?? `HTTP ${res.status}`)), { problems: data.problems });
    return data;
  }

  /** Konten vom Server holen (einmal; `force` erneut). Ohne Server bleibt die Liste leer. */
  load(force = false): Promise<void> {
    if (this.loading && !force) return this.loading;
    const generation = ++this.generation;
    this.loading = (async () => {
      const server = await serverAccess().catch(() => undefined);
      if (generation !== this.generation) return;
      if (!server) { calendarStore().setWritable([], []); this.set({ server: undefined, accounts: [], loaded: true, problems: NONE }); return; }
      if (server.url !== this.state.server?.url || server.token !== this.state.server?.token) {
        calendarStore().setWritable([], []);
        this.set({ server, accounts: [], loaded: false, failed: false, problems: NONE });
      }
      try {
        const { accounts } = await this.call<{ accounts: CalDavAccountInfo[] }>("GET", "/calendar/v1/accounts");
        if (generation !== this.generation) return;
        this.set({ accounts, loaded: true, failed: false });
      } catch {
        if (generation === this.generation) this.set({ loaded: true, failed: true });
        return;
      }
      await this.loadEvents();
    })();
    return this.loading;
  }

  /** Termine der nächsten Tage in die Kalender-Ansicht und auf Home legen (über calendarStore). */
  async loadEvents(): Promise<void> {
    if (!this.state.accounts.length) { calendarStore().setWritable([], []); if (this.state.problems.length) this.set({ problems: NONE }); return; }
    const generation = this.generation;
    const { fromMs, toMs } = agendaWindow(Date.now());
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      const r = await this.call<{ calendars: CalendarState["writable"]; events: CalendarEvent[]; problems?: CalDavProblem[] }>("GET", `/calendar/v1/events?from=${fromMs}&to=${toMs}&zone=${encodeURIComponent(zone)}`);
      if (generation !== this.generation) return;
      this.set({ failed: false, problems: problemsOf(r) });
      calendarStore().setWritable([...r.calendars].sort((a, b) => Number(a.readOnly) - Number(b.readOnly)), r.events);
    } catch (e) {
      if (generation !== this.generation) return;
      // Antwortet kein Konto, nennt der Server trotzdem je Konto den Grund. Termine eines Kontos, dessen Anmeldung
      // nicht mehr gilt, bleiben nicht stehen (sie ließen sich weder prüfen noch ändern).
      const problems = problemsOf(e);
      if (problems.length) calendarStore().setWritable([], []);
      this.set({ failed: true, problems });
    }
  }

  /** Für `calendarStore().refresh()`: den Stand der nächsten Tage neu holen, auch ohne geöffneten Kalender. */
  refreshEvents(): Promise<void> {
    return this.state.loaded && !this.state.failed ? this.loadEvents() : this.load(this.state.loaded);
  }

  /** Termine der verbundenen Konten in einem beliebigen Fenster (andere Wochen in der Kalender-Ansicht). */
  async eventsBetween(fromMs: number, toMs: number): Promise<CalendarEvent[]> {
    if (!this.state.accounts.length) return [];
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const r = await this.call<{ events: CalendarEvent[] }>("GET", `/calendar/v1/events?from=${fromMs}&to=${toMs}&zone=${encodeURIComponent(zone)}`);
    return r.events;
  }

  /** Ein Werkzeug des Servers ausführen (Anlegen, Ändern, Löschen aus der Ansicht); danach neu laden. */
  async run(name: string, input: Record<string, string | boolean>): Promise<string> {
    // `view`: aus der Ansicht, von einem Menschen – der Server lässt dann auch Google Calendar zu (für Agenten nicht).
    const r = await this.call<{ text: string; isError: boolean }>("POST", "/calendar/v1/tool", { name, input, view: true });
    // Auch nach einem Fehler neu laden: wurde der Termin woanders geändert, steht danach die neue Fassung im Kalender.
    if (r.isError) { void this.loadEvents().catch(() => undefined); throw new Error(r.text.replace(/^Calendar failed: /, "")); }
    await this.loadEvents();
    return r.text;
  }

  async add(input: { name?: string; server: string; user: string; password: string }): Promise<{ account: CalDavAccountInfo; calendars: number }> {
    const r = await this.call<{ account: CalDavAccountInfo; calendars: number }>("POST", "/calendar/v1/accounts", input);
    this.set({ accounts: [...this.state.accounts.filter((a) => a.id !== r.account.id), r.account] });
    void this.loadEvents();
    return r;
  }

  async remove(id: string): Promise<void> {
    try {
      await this.call("DELETE", `/calendar/v1/accounts/${encodeURIComponent(id)}`);
    } catch (e) {
      // Google Calendar hängt an der Anmeldung des Postfachs: wurde das Postfach eben entfernt (eine Zeile, „Remove“
      // für beide), ist der Kalender schon mit weg.
      const account = this.state.accounts.find((a) => a.id === id);
      if (account?.auth !== "google") throw e;
      const { accounts } = await this.call<{ accounts: CalDavAccountInfo[] }>("GET", "/calendar/v1/accounts");
      if (accounts.some((a) => a.id === id)) throw e;
    }
    this.set({ accounts: this.state.accounts.filter((a) => a.id !== id) });
    await this.loadEvents();
  }

  /** Werkzeuge für den Chat – nur mit Server und mindestens einem Konto. */
  tools(): ToolHost | undefined {
    const { server, accounts } = this.state;
    // Google Calendar zählt hier nicht: der Server gibt ihn Chat und Agenten nicht (Googles MCP-Server sind der Weg).
    return server && accounts.some((a) => a.auth !== "google") ? httpCalDavTools(server) : undefined;
  }
}

let shared: CalDavStore | undefined;
export const caldavStore = (): CalDavStore => {
  if (!shared) {
    const store = shared = new CalDavStore();
    calendarStore().addSource(() => store.refreshEvents());
    void store.load();
    // Google Calendar hängt an der Anmeldung eines Postfachs: verschwindet das Postfach („Remove“ in Connections oder
    // Mail), ist am Server auch der Kalender weg – dann die Liste neu holen statt eine tote Zeile zu zeigen.
    const mail = mailStore();
    let seen = mail.getState().accounts;
    mail.subscribe(() => {
      const { accounts, availability } = mail.getState();
      if (accounts === seen || availability !== "ready") return;
      seen = accounts;
      if (store.getState().accounts.some((a) => a.auth === "google" && a.mailbox && !accounts.some((m) => m.id === a.mailbox))) void store.load(true);
    });
  }
  return shared;
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Beschriftungen je bekanntem Anbieter; „other“ fragt nach der Adresse des Servers. */
const KNOWN = {
  icloud: { ...CALDAV_PRESETS.icloud, user: "Apple ID", password: "App-specific password" },
  infomaniak: { ...CALDAV_PRESETS.infomaniak, user: "Infomaniak ID", password: "Application password" },
} as const;

function CalDavForm({ preset, onDone, onCancel }: { preset: keyof typeof KNOWN | "other"; onDone(message?: string): void; onCancel(): void }) {
  const known = preset === "other" ? undefined : KNOWN[preset];
  // undefined = noch nicht bekannt, null = kein Server (dann nichts zum Ausfüllen zeigen)
  const [target, setTarget] = useState<string | null | undefined>(() => caldavStore().getState().server?.url);
  useEffect(() => {
    if (target !== undefined) return;
    let live = true;
    void caldavStore().load().then(() => serverAccess()).then((s) => { if (live) setTarget(s?.url ?? null); }, () => { if (live) setTarget(null); });
    return () => { live = false; };
  }, [target]);
  const [server, setServer] = useState<string>(known?.server ?? "");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const add = () => {
    if (!target || target !== caldavStore().getState().server?.url) {
      setError("Connect a Based server and reopen this form before saving.");
      return;
    }
    setBusy(true); setError(undefined);
    caldavStore().add({ server, user, password, ...(known ? { name: known.name } : {}) })
      .then((r) => onDone(`Connected ${r.account.name} with ${r.calendars} calendar${r.calendars === 1 ? "" : "s"}.`), (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  // Ohne Based-Server lässt sich nichts speichern: das steht da, bevor jemand ein Passwort eintippt (wie bei iCloud).
  if (target === undefined) return <p role="status" className="t-desc">Checking your Based server…</p>;
  if (!target) return (
    <div className="conn-form">
      <p className="t-desc">Calendar accounts live on your Based server. Connect it first, then come back to add this calendar.</p>
      <div className="conn-form-actions">
        <BasedButton label="Cancel" variant="ghost" onClick={onCancel} />
        <BasedButton label="Open Sync & server" variant="primary" onClick={() => { onDone(); window.location.hash = routeToHash({ name: "settings", page: "sync" }); }} />
      </div>
    </div>
  );
  return (
    <ConnectionForm submit="Connect calendar" busy={busy} disabled={!server.trim() || !user.trim() || !password} onSubmit={add} onCancel={onCancel}>
      <p className="t-desc">{known ? known.help : "Any CalDAV server (Nextcloud, mailbox.org and others)."} Your calendars then show in Calendar and on Home, and you can add and change events. The password is stored encrypted on {serverPlace(target)}. Inviting guests and deleting events always ask you first.</p>
      {known ? null : <BasedField label="Server address" type="url" value={server} onChange={setServer} placeholder="https://…" autoComplete="off" required />}
      <BasedField label={known?.user ?? "User name"} value={user} onChange={(v) => { setUser(v); setError(undefined); }} autoComplete="off" autoFocus required />
      <BasedField label={known?.password ?? "Password"} type="password" value={password} onChange={(v) => { setPassword(v); setError(undefined); }} autoComplete="off" required {...(error ? { error } : {})} />
    </ConnectionForm>
  );
}

/** Kennung des Angebots „Google Calendar“ (Marktplatz, connections/providers.ts). */
export const GOOGLE_CALENDAR_OFFER = "caldav:google";

/** Angebot, über das ein CalDAV-Konto kam (Logo, „schon verbunden“ im Marktplatz), nach der Adresse des Servers. */
export function caldavOffer(server: string, auth?: "google"): string {
  if (auth === "google") return GOOGLE_CALENDAR_OFFER;
  if (server === CALDAV_PRESETS.icloud.server) return "account:icloud";
  if (server === CALDAV_PRESETS.infomaniak.server) return "caldav:infomaniak";
  if (server === CALDAV_PRESETS.fastmail.server) return "account:fastmail";
  return "caldav:other";
}

export function caldavConnectionSource(): ConnectionSource {
  const store = caldavStore();
  let version = 0;
  return {
    id: "caldav",
    subscribe: (fn) => store.subscribe(() => { version++; fn(); }),
    getVersion: () => version,
    items: () => store.getState().accounts.map((a): ConnectionItem => {
      const { failed, problems, server } = store.getState();
      const google = a.auth === "google";
      const problem = problems.find((p) => p.account === a.id);
      // Ein Grund je Konto geht vor: dann ist nur dieses Konto gestört, nicht alle.
      const broken = problem !== undefined || (failed === true && !problems.length);
      return {
        offerID: caldavOffer(a.server, a.auth),
        id: `caldav:${a.id}`, group: "accounts", account: a.user.toLowerCase(), name: a.name, detail: `${a.user} · ${serverLabel(server?.url)}`, icon: "calendar",
        state: broken ? "reconnect" : "configured",
        stateText: problem?.message ?? (broken ? "Could not refresh calendars" : google ? "Google Calendar · read and write" : "CalDAV · access depends on the calendar"),
        actions: [
          google && problem?.signIn && a.mailbox
            ? { id: "reconnect", label: "Sign in again", run: async () => { await addGoogleCalendar(a.mailbox!); } }
            : { id: "reconnect", label: "Check again", run: () => store.load(true) },
          // Nicht „remove“: in der gemeinsamen Zeile mit Gmail nimmt „Remove“ die ganze Anmeldung weg (der Kalender geht
          // dann mit, siehe caldavStore), das hier trennt nur den Kalender.
          google
            ? { id: "disconnect-calendar", label: "Disconnect calendar", danger: true, confirm: "Based stops showing and changing the calendars of this Google account. Mail and contacts stay connected, and nothing changes in Google Calendar. To withdraw the permission itself, remove Based in your Google Account under Third-party connections.", run: () => store.remove(a.id) }
            : { id: "remove", label: "Remove", danger: true, confirm: "Based forgets this account and its password. The calendar itself does not change.", run: () => store.remove(a.id) },
        ],
      };
    }),
    offers: () => [
      // Google Calendar mit der Google-Anmeldung des Servers (dieselbe wie Gmail): ./googleCalendar.tsx
      { id: GOOGLE_CALENDAR_OFFER, group: "accounts", name: "Google Calendar", purpose: "Your Google calendars, read and write, with the Google sign-in of your Based server.", icon: "calendar", access: "write", how: "Sign in with Google", keywords: ["google", "calendar", "gcal", "gmail", "events", "write"], Form: GoogleCalendarForm },
      // iCloud mit Mail und Kalender in einem: connections/accountSource.tsx (Etappe 2)
      { id: "caldav:other", group: "accounts", name: "CalDAV calendar", purpose: "Fastmail, Nextcloud and other calendars with a CalDAV address, read and write.", icon: "calendar", keywords: ["calendar", "caldav", "fastmail", "nextcloud", "write"], Form: (p) => <CalDavForm preset="other" {...p} /> },
      // Infomaniak (gewünscht in der Abnahme E1): Kalender über CalDAV mit der Infomaniak-Kennung. Mail hat dort ein
      // eigenes Passwort je Adresse, deshalb zwei Einträge statt eines gemeinsamen Kontos wie bei iCloud.
      { id: "caldav:infomaniak", group: "accounts", name: "Infomaniak Calendar", purpose: "Your Infomaniak calendars (kSuite, my kSuite), read and write, over CalDAV.", icon: "calendar", keywords: ["infomaniak", "ksuite", "calendar", "caldav", "write", "ik.me"], Form: (p) => <CalDavForm preset="infomaniak" {...p} /> },
    ] satisfies ConnectionOffer[],
    refresh: () => void store.load(true),
  };
}
