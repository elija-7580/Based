// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Konto, eine Anmeldung (Plan „Based benutzbar machen“, Etappe 2; Codex-Review F19/R7, 13.12.2026): der eine Weg,
// ein Konto mit allem anzulegen, was derselbe Login öffnet (`POST /accounts/v1`, apps/server/src/accounts-routes.ts).
// Connections („iCloud“, „Fastmail“) und Mail („Add account“ mit einer iCloud- oder Fastmail-Adresse) nehmen beide
// diesen Weg; ohne UI-Abhängigkeiten, damit Mail ihn ohne Kreis über die Connections-Formulare nutzen kann.
import { calendarForMail, calendarOfMail, withOperation, type AccountProvider, type LinkedAccount } from "@based/brain/mail";
import { caldavStore } from "../calendar/caldav.js";
import { mailStore, serverAccess } from "../mail/store.js";
import { connectionSources } from "./sources.js";

type Outcome = { ok: true; id: string } | { ok: false; error: string; field?: string };
export interface AddAccountResult { provider: string; mail?: Outcome; calendar?: Outcome; account?: LinkedAccount; error?: string }

/** Fehler des Servers mit dem Feld, an dem er steht (Passwort, Adresse), wie Mail ihn am Feld zeigt. */
export class LinkedAccountError extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

/** Ein Konto mit einer Anmeldung anlegen (Mail und, wo möglich, Kalender); danach beide Bereiche neu laden. */
export async function addAccount(input: { email: string; password: string; provider: AccountProvider; name?: string }, expectedURL?: string): Promise<AddAccountResult> {
  const server = await serverAccess();
  if (!server) throw new Error("Accounts live on your Based server. Connect one under Settings → Sync first.");
  if (expectedURL && server.url !== expectedURL) throw new Error("The Based server changed. Reopen the account form.");
  const res = await fetch(server.url.replace(/\/+$/, "") + withOperation("/accounts/v1"), { method: "POST", redirect: "error", cache: "no-store", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify(input) });
  const data = (await res.json().catch(() => ({}))) as AddAccountResult & { field?: string };
  if (res.status === 404 && !data.error) throw new Error("Your Based server is too old for this. Update it and try again.");
  if (!res.ok) throw new LinkedAccountError(data.error ?? `HTTP ${res.status}`, data.field ?? (data.mail && !data.mail.ok ? data.mail.field : undefined));
  await Promise.all([mailStore().refresh().catch(() => undefined), caldavStore().load(true)]);
  if (data.calendar?.ok) connectionSources.list().find(s => s.id === "contacts")?.refresh?.();
  return data;
}

/** Was nach dem Anlegen zu sagen ist: was verbunden ist und was (mit welchem Grund) nicht. */
export function addedMessage(r: AddAccountResult): string {
  const ok = [r.mail?.ok ? "mail" : "", r.calendar?.ok ? "calendar" : ""].filter(Boolean);
  const failed = [r.mail && !r.mail.ok ? `Mail: ${r.mail.error}` : "", r.calendar && !r.calendar.ok ? `Calendar: ${r.calendar.error}` : ""].filter(Boolean);
  return [`Connected ${r.provider} ${ok.join(" and ")}.`, ...failed].join(" ");
}

/** Kalenderkonten desselben Anbieters mit einem dieser Anmeldenamen (`imapHost` ist der Mailserver des Kontos). */
function calendarsOf(imapHost: string, logins: readonly string[]) {
  const same = new Set(logins.map((l) => l.toLowerCase()).filter(Boolean));
  return caldavStore().getState().accounts.filter((a) => a.auth !== "google" && same.has(a.user.toLowerCase()) && calendarOfMail(imapHost, a.server));
}

/**
 * Der Kalender, den dieses Mailkonto öffnen könnte, der aber nicht verbunden ist (Elijá, 28.12.2026: iCloud stand als
 * „Connected“ da, verbunden war nur die Mail). Nichts, solange nicht feststeht, welche Kalender der Server kennt.
 */
export function missingCalendar(imapHost: string | undefined, logins: readonly string[]): { server: string; name: string } | undefined {
  const { server, accounts, loaded, failed } = caldavStore().getState();
  if (!imapHost || !server || !loaded || (failed && !accounts.length)) return undefined;
  return calendarsOf(imapHost, logins).length ? undefined : calendarForMail(imapHost);
}

/**
 * Neues Passwort der Mail auch für den Kalender desselben Anbieters nutzen (`imapHost` ist der Server, der es gerade
 * angenommen hat). Fehlt der Kalender, wird er damit verbunden. Gibt es ihn, nur wenn genau dieser gestört ist: einer,
 * der läuft, kann ein eigenes Passwort haben. Die Rückgabe ist der Satz für die Meldung, leer, wenn nichts zu sagen ist.
 */
export async function renewCalendar(imapHost: string, logins: readonly string[], password: string): Promise<string> {
  const store = caldavStore(), { problems } = store.getState();
  const missing = missingCalendar(imapHost, logins);
  if (missing) {
    // Der eigene Benutzername der Mail geht vor (Adresse auf eigener Domain); CalDAV will ihn immer als ganze Adresse.
    const user = logins.filter((l) => l.includes("@")).at(-1);
    if (!user) return "";
    return store.add({ ...missing, user, password }).then(() => `Connected your ${missing.name} calendars.`,
      (e: unknown) => `Calendar not connected: ${e instanceof Error ? e.message : String(e)}`);
  }
  const broken = calendarsOf(imapHost, logins).filter((a) => problems.some((p) => p.account === a.id && !p.pending));
  const done = await Promise.all(broken.map((a) => store.add({ server: a.server, user: a.user, password, name: a.name }).then(() => true, () => false)));
  return done.every(Boolean) ? "" : "The calendar did not accept this password.";
}
