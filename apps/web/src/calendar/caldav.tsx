// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender mit Schreibrecht (iCloud und andere CalDAV-Server) in der App. Konto und Passwort liegen beim
// Based-Server (`/calendar/v1/accounts`, verschlüsselt); Browser dürfen CalDAV nicht direkt. Die App kennt nur die
// Liste der Konten und gibt dem Chat die Werkzeuge `calendar_*`, die der Server ausführt.
import { agendaWindow, CALDAV_PRESETS, httpCalDavTools, type CalDavAccountInfo, type CalendarEvent } from "@based/brain/calendar";
import type { ToolHost } from "@based/brain";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { routeToHash } from "../shell/router.js";
import { serverLabel, serverPlace } from "../connections/model.js";
import { ConnectionForm } from "../connections/builtin.js";
import type { ConnectionItem, ConnectionOffer, ConnectionSource } from "../connections/sources.js";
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

/** Angebot, über das ein CalDAV-Konto kam (Logo, „schon verbunden“ im Marktplatz), nach der Adresse des Servers. */
export function caldavOffer(server: string): string {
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
    items: () => store.getState().accounts.map((a): ConnectionItem => ({
      ...(caldavOffer(a.server) ? { offerID: caldavOffer(a.server)! } : {}),
      id: `caldav:${a.id}`, group: "accounts", account: a.user.toLowerCase(), name: a.name, detail: `${a.user} · ${serverLabel(store.getState().server?.url)}`, icon: "calendar",
      state: store.getState().failed ? "reconnect" : "configured",
      stateText: store.getState().failed ? "Could not refresh calendars" : "CalDAV · access depends on the calendar",
      actions: [{ id: "reconnect", label: "Check again", run: () => store.load(true) }, { id: "remove", label: "Remove", danger: true, confirm: "Based forgets this account and its password. The calendar itself does not change.", run: () => store.remove(a.id) }],
    })),
    offers: () => [
      // iCloud mit Mail und Kalender in einem: connections/accountSource.tsx (Etappe 2)
      { id: "caldav:other", group: "accounts", name: "CalDAV calendar", purpose: "Fastmail, Nextcloud and other calendars with a CalDAV address, read and write.", icon: "calendar", keywords: ["calendar", "caldav", "fastmail", "nextcloud", "write"], Form: (p) => <CalDavForm preset="other" {...p} /> },
      // Infomaniak (gewünscht in der Abnahme E1): Kalender über CalDAV mit der Infomaniak-Kennung. Mail hat dort ein
      // eigenes Passwort je Adresse, deshalb zwei Einträge statt eines gemeinsamen Kontos wie bei iCloud.
      { id: "caldav:infomaniak", group: "accounts", name: "Infomaniak Calendar", purpose: "Your Infomaniak calendars (kSuite, my kSuite), read and write, over CalDAV.", icon: "calendar", keywords: ["infomaniak", "ksuite", "calendar", "caldav", "write", "ik.me"], Form: (p) => <CalDavForm preset="infomaniak" {...p} /> },
    ] satisfies ConnectionOffer[],
    refresh: () => void store.load(true),
  };
}
