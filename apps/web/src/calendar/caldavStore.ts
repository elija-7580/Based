// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender mit Schreibrecht (iCloud und andere CalDAV-Server) in der App. Konto und Passwort liegen beim
// Based-Server (`/calendar/v1/accounts`, verschlüsselt); Browser dürfen CalDAV nicht direkt. Die App kennt nur die
// Liste der Konten und gibt dem Chat die Werkzeuge `calendar_*`, die der Server ausführt.
//
// Nur die Daten, ohne Oberfläche: `calendarStore()` holt dieses Modul schon beim Start (Termine auf Home, Routinen
// „vor einem Termin“). Formular und Eintrag für Connections stehen in ./caldav.tsx; läge beides zusammen, lüde der
// Start das Verbinden-Formular und mit ihm den Chat-Code (e2e/beta-build.spec.ts: „laden keinen Chat- oder Agenten-Code“).
import { agendaWindow, httpCalDavTools, type CalDavAccountInfo, type CalendarEvent } from "@based/brain/calendar";
import type { ToolHost } from "@based/brain";
import { serverAccess } from "../mail/store.js";
import { calendarStore, type CalendarState } from "./store.js";

type Server = { url: string; token: string };
interface State { failed?: boolean; server?: Server | undefined; accounts: CalDavAccountInfo[]; loaded: boolean }

class CalDavStore {
  private state: State = { accounts: [], loaded: false };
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
    const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (!res.ok) throw new Error(res.status === 404 && !data.error ? "Your Based server is too old for this. Update it and try again." : (data.error ?? `HTTP ${res.status}`));
    return data;
  }

  /** Konten vom Server holen (einmal; `force` erneut). Ohne Server bleibt die Liste leer. */
  load(force = false): Promise<void> {
    if (this.loading && !force) return this.loading;
    const generation = ++this.generation;
    this.loading = (async () => {
      const server = await serverAccess().catch(() => undefined);
      if (generation !== this.generation) return;
      if (!server) { calendarStore().setWritable([], []); this.set({ server: undefined, accounts: [], loaded: true }); return; }
      if (server.url !== this.state.server?.url || server.token !== this.state.server?.token) {
        calendarStore().setWritable([], []);
        this.set({ server, accounts: [], loaded: false, failed: false });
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
    if (!this.state.accounts.length) { calendarStore().setWritable([], []); return; }
    const generation = this.generation;
    const { fromMs, toMs } = agendaWindow(Date.now());
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      const r = await this.call<{ calendars: CalendarState["writable"]; events: CalendarEvent[] }>("GET", `/calendar/v1/events?from=${fromMs}&to=${toMs}&zone=${encodeURIComponent(zone)}`);
      if (generation !== this.generation) return;
      this.set({ failed: false });
      calendarStore().setWritable([...r.calendars].sort((a, b) => Number(a.readOnly) - Number(b.readOnly)), r.events);
    } catch { if (generation === this.generation) this.set({ failed: true }); }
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
    const r = await this.call<{ text: string; isError: boolean }>("POST", "/calendar/v1/tool", { name, input });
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
    await this.call("DELETE", `/calendar/v1/accounts/${encodeURIComponent(id)}`);
    this.set({ accounts: this.state.accounts.filter((a) => a.id !== id) });
    await this.loadEvents();
  }

  /** Werkzeuge für den Chat – nur mit Server und mindestens einem Konto. */
  tools(): ToolHost | undefined {
    const { server, accounts } = this.state;
    return server && accounts.length ? httpCalDavTools(server) : undefined;
  }
}

let shared: CalDavStore | undefined;
export const caldavStore = (): CalDavStore => {
  if (!shared) {
    const store = shared = new CalDavStore();
    calendarStore().addSource(() => store.refreshEvents());
    void store.load();
  }
  return shared;
};
