// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Konto, eine Anmeldung (Plan „Based benutzbar machen“, Etappe 2; Codex-Review F19/R7, 13.12.2026): der eine Weg,
// ein Konto mit allem anzulegen, was derselbe Login öffnet (`POST /accounts/v1`, apps/server/src/accounts-routes.ts).
// Connections („iCloud“, „Fastmail“) und Mail („Add account“ mit einer iCloud- oder Fastmail-Adresse) nehmen beide
// diesen Weg; ohne UI-Abhängigkeiten, damit Mail ihn ohne Kreis über die Connections-Formulare nutzen kann.
import type { AccountProvider, LinkedAccount } from "@based/brain/mail";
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
  const res = await fetch(server.url.replace(/\/+$/, "") + "/accounts/v1", { method: "POST", redirect: "error", cache: "no-store", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify(input) });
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
