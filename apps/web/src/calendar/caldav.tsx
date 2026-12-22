// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kalender mit Schreibrecht (iCloud und andere CalDAV-Server) in der App. Konto und Passwort liegen beim
// Based-Server (`/calendar/v1/accounts`, verschlüsselt); Browser dürfen CalDAV nicht direkt. Die App kennt nur die
// Liste der Konten und gibt dem Chat die Werkzeuge `calendar_*`, die der Server ausführt.
import { CALDAV_PRESETS } from "@based/brain/calendar";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { routeToHash } from "../shell/router.js";
import { serverLabel, serverPlace } from "../connections/model.js";
import { ConnectionForm } from "../connections/builtin.js";
import type { ConnectionItem, ConnectionOffer, ConnectionSource } from "../connections/sources.js";
import { serverAccess } from "../mail/store.js";
import { caldavStore } from "./caldavStore.js";

// Der Speicher der Konten und Termine liegt ohne Oberfläche in ./caldavStore.ts (wird schon beim Start gebraucht).
export { caldavStore };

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
