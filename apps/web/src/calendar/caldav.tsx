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
import { CALDAV_PRESETS } from "@based/brain/calendar";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { routeToHash } from "../shell/router.js";
import { hiddenCalendarIDs } from "../shell/storage.js";
import { calendarKey } from "./known.js";
import { serverLabel, serverPlace } from "../connections/model.js";
import { ConnectionForm } from "../connections/builtin.js";
import type { ConnectionItem, ConnectionOffer, ConnectionSource } from "../connections/sources.js";
import { serverAccess } from "../mail/store.js";
import { addGoogleCalendar, GoogleCalendarForm } from "./googleCalendar.js";
import { caldavStore } from "./caldavStore.js";

// Der Speicher der Konten und Termine liegt ohne Oberfläche in ./caldavStore.ts (wird schon beim Start gebraucht).
export { caldavStore };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Beschriftungen je bekanntem Anbieter; „other“ fragt nach der Adresse des Servers. */
const KNOWN = {
  icloud: { ...CALDAV_PRESETS.icloud, user: "Apple ID", password: "App-specific password" },
  infomaniak: { ...CALDAV_PRESETS.infomaniak, user: "Infomaniak ID", password: "Application password" },
} as const;

export function CalDavForm({ preset, linked, onDone, onCancel }: { linked?: { name: string; server: string; login: string }; preset: keyof typeof KNOWN | "other"; onDone(message?: string): void; onCancel(): void }) {
  const known = linked ? {
    name: linked.name, server: linked.server, user: linked.name === "iCloud" ? "Apple ID" : "User name",
    password: "App-specific password", help: "This connects only your calendar. Your mailbox and its password stay unchanged.",
  } : preset === "other" ? undefined : KNOWN[preset];
  // undefined = noch nicht bekannt, null = kein Server (dann nichts zum Ausfüllen zeigen)
  const [target, setTarget] = useState<Awaited<ReturnType<typeof serverAccess>> | null>(() => caldavStore().getState().server);
  useEffect(() => {
    if (target !== undefined) return;
    let live = true;
    void caldavStore().load().then(() => serverAccess()).then((s) => { if (live) setTarget(s ?? null); }, () => { if (live) setTarget(null); });
    return () => { live = false; };
  }, [target]);
  const [server, setServer] = useState<string>(known?.server ?? "");
  const [user, setUser] = useState(linked?.login ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const add = () => {
    const current = caldavStore().getState().server;
    if (!target || current?.url !== target.url || current.token !== target.token) {
      setError("Connect a Based server and reopen this form before saving.");
      return;
    }
    setBusy(true); setError(undefined);
    caldavStore().add({ server, user: user.trim(), password, ...(known ? { name: known.name } : {}) })
      .then((r) => {
        if (r.firstRead === "pending") return onDone("Account saved. Calendars are still loading.");
        if (r.firstRead === "failed") return onDone("Account saved. Could not load events. Choose Check again in Connections.");
        onDone(r.calendars === 0 ? `Connected ${r.account.name}. No calendars found. Check calendar access and try again.` : `Connected ${r.account.name} with ${r.calendars} calendar${r.calendars === 1 ? "" : "s"}.`);
      }, (e: unknown) => { setBusy(false); setError(message(e)); });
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
    <ConnectionForm submit="Connect calendar" busy={busy} disabled={!server.trim() || !user.trim() || !password} onSubmit={add} onCancel={linked ? undefined : onCancel}>
      <p className="t-desc">{known ? known.help : "Any CalDAV server (Nextcloud, mailbox.org and others)."} Your calendars then show in Calendar and on Home, and you can add and change events on calendars that allow editing. The password is stored encrypted on {serverPlace(target.url)}. Inviting guests and deleting events always ask you first.</p>
      {known ? null : <BasedField label="Server address" type="url" value={server} onChange={setServer} placeholder="https://…" autoComplete="off" required />}
      <BasedField label={known?.user ?? "User name"} value={user} onChange={(v) => { setUser(v); setError(undefined); }} autoComplete="off" autoFocus={!linked} required />
      <BasedField label={known?.password ?? "Password"} type="password" value={password} onChange={(v) => { setPassword(v); setError(undefined); }} autoComplete="off" autoFocus={!!linked} required {...(error ? { error } : {})} />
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
    subscribe: (fn) => {
      const changed = () => { version++; fn(); };
      const off = store.subscribe(changed), offHidden = hiddenCalendarIDs.subscribe(changed);
      return () => { off(); offHidden(); };
    },
    getVersion: () => version,
    items: () => store.getState().accounts.map((a): ConnectionItem => {
      const { failed, problems, server, syncing, read, accounts } = store.getState();
      const google = a.auth === "google";
      const problem = problems.find((p) => p.account === a.id);
      // Ein Grund je Konto geht vor: dann ist nur dieses Konto gestört, nicht alle.
      const pending = problem?.pending === true || (!problem && syncing && !read);
      const broken = (problem !== undefined && !pending) || (failed === true && !problems.length);
      // Older servers omit account identifiers. With multiple accounts the names can't be assigned safely.
      const calendars = read && !pending && !broken && (accounts.length === 1 || read.calendars.every(c => c.account))
        ? read.calendars.filter(c => c.account === a.id || !c.account) : undefined;
      const hidden = hiddenCalendarIDs.get();
      const allHidden = calendars?.length && calendars.every(c => hidden.includes(calendarKey(c.id)));
      // Report only the permissions advertised by this account. Never probe writes.
      const access = (readOnly: boolean | undefined) => readOnly === true ? "Read only" : readOnly === false ? "Editing allowed" : "Editing unverified";
      const permissions = [...new Set(calendars?.map(c => access(c.readOnly)))];
      const checked = read && new Date(read.at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
      const detail = calendars && read ? [
        calendars.length ? permissions.map(label => label + " — " + calendars.filter(c => access(c.readOnly) === label).map(c => c.name).join(", ")).join(" · ") : "Check calendar access.",
        google ? "Agent access is separate in Google Workspace tools" : "Agent access unverified",
        allHidden ? "All calendars hidden" : "",
        "Last checked " + checked,
      ].filter(Boolean).join(" · ") : failed && !problems.length && checked && read?.calendars.some(c =>
        c.account === a.id || (!c.account && accounts.length === 1))
        ? "Last successful read " + checked + " · Current access unverified" : undefined;
      return {
        offerID: caldavOffer(a.server, a.auth),
        id: `caldav:${a.id}`, group: "accounts", account: a.user.toLowerCase(), name: a.name, detail: `${a.user} · ${serverLabel(server?.url)}`, icon: "calendar",
        state: broken ? "reconnect" : pending ? "connecting" : "configured",
        ...(detail ? { calendarRead: { detail, empty: !calendars?.length } } : {}),
        stateText: problem?.message ?? (broken ? "Could not refresh calendars" : google ? "Google Calendar" : calendars?.length ? "CalDAV" : "CalDAV · access depends on the calendar"),
        actions: [
          google && problem?.signIn && a.mailbox
            ? { id: "reconnect", label: "Sign in again", waits: true, run: async (signal) => { await addGoogleCalendar(a.mailbox!, signal); } }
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
      // eigenes Gerätepasswort je Adresse, deshalb zwei Einträge statt eines gemeinsamen Kontos wie bei iCloud.
      { id: "caldav:infomaniak", group: "accounts", name: "Infomaniak Calendar", purpose: "Your Infomaniak calendars (kSuite, my kSuite), read and write, over CalDAV.", icon: "calendar", keywords: ["infomaniak", "ksuite", "calendar", "caldav", "write", "ik.me"], Form: (p) => <CalDavForm preset="infomaniak" {...p} /> },
    ] satisfies ConnectionOffer[],
    problem: () => { const { accounts, unread } = store.getState(); return accounts.length ? undefined : unread; },
    refresh: () => void store.load(true),
  };
}
