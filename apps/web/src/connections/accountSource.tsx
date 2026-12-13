// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Plan „Based benutzbar machen“, Etappe 2 (12.12.2026): ein Konto je Anbieter. Mac-Test: das iCloud-App-Passwort
// musste für Mail (Bereich Mail) und Kalender (Connections) getrennt eingetragen werden. Hier gibt man es einmal ein;
// der Server legt alles an, was derselbe Login öffnet (`POST /accounts/v1`, apps/server/src/accounts-routes.ts), und
// die Seite zeigt Mail und Kalender als eine Zeile (`mergeAccounts`, ./model.ts).
import { accountPlan, type AccountProvider, type LinkedAccount } from "@based/brain/mail";
import { BasedField } from "@based/ui/astryx";
import { useState } from "react";
import { caldavStore } from "../calendar/caldav.js";
import { mailStore, serverAccess } from "../mail/store.js";
import { ConnectionForm } from "./builtin.js";
import { serverLabel } from "./model.js";
import type { ConnectionOffer, ConnectionSource } from "./sources.js";

type Outcome = { ok: true; id: string } | { ok: false; error: string };
export interface AddAccountResult { provider: string; mail?: Outcome; calendar?: Outcome; account?: LinkedAccount; error?: string }

/** Ein Konto mit einer Anmeldung anlegen (Mail und, wo möglich, Kalender); danach beide Bereiche neu laden. */
export async function addAccount(input: { email: string; password: string; provider: AccountProvider }): Promise<AddAccountResult> {
  const server = await serverAccess();
  if (!server) throw new Error("Accounts live on your Based server. Connect one under Settings → Sync first.");
  const res = await fetch(server.url.replace(/\/+$/, "") + "/accounts/v1", { method: "POST", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify(input) });
  const data = (await res.json().catch(() => ({}))) as AddAccountResult;
  if (res.status === 404 && !data.error) throw new Error("Your Based server is too old for this. Update it and try again.");
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  await Promise.all([mailStore().refresh().catch(() => undefined), caldavStore().load(true)]);
  return data;
}

/** Was nach dem Anlegen zu sagen ist: was verbunden ist und was (mit welchem Grund) nicht. */
export function addedMessage(r: AddAccountResult): string {
  const ok = [r.mail?.ok ? "mail" : "", r.calendar?.ok ? "calendar" : ""].filter(Boolean);
  const failed = [r.mail && !r.mail.ok ? `Mail: ${r.mail.error}` : "", r.calendar && !r.calendar.ok ? `Calendar: ${r.calendar.error}` : ""].filter(Boolean);
  return [`Connected ${r.provider} ${ok.join(" and ")}.`, ...failed].join(" ");
}

const PRESETS: Record<"icloud" | "fastmail", { name: string; placeholder: string }> = {
  icloud: { name: "iCloud", placeholder: "you@icloud.com" },
  fastmail: { name: "Fastmail", placeholder: "you@fastmail.com" },
};

function AccountForm({ provider, onDone, onCancel }: { provider: "icloud" | "fastmail"; onDone(message?: string): void; onCancel(): void }) {
  const [target] = useState(() => caldavStore().getState().server?.url);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Ohne vollständige Adresse (auch mitten im Tippen, „name@“): was der Anbieter grundsätzlich öffnet (eigene Domains
  // gehören ebenso dazu). `accountPlan` gibt für „name@“ nichts zurück – ohne Rückfall fiel die Seite beim Tippen leer.
  const plan = accountPlan(email, provider) ?? accountPlan(`you@${provider === "icloud" ? "icloud.com" : "fastmail.com"}`, provider)!;
  const save = () => {
    setBusy(true); setError(undefined);
    addAccount({ email, password, provider }).then((r) => onDone(addedMessage(r)), (e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); });
  };
  return (
    <ConnectionForm submit="Connect account" busy={busy} disabled={!email.includes("@") || !password} onSubmit={save} onCancel={onCancel}>
      <p className="t-desc">One sign-in connects {plan.calendar ? "your mail and your calendars" : "your mail"}. The password is stored encrypted on {serverLabel(target)}. Sending mail, inviting guests and deleting events always ask you first.</p>
      {plan.appPassword ? <p className="t-desc">{PRESETS[provider].name} needs an app password here, not your normal password. <a href={plan.appPassword.url} target="_blank" rel="noreferrer noopener">{plan.appPassword.label}</a></p> : null}
      <BasedField label="Email address" type="email" value={email} onChange={(v) => { setEmail(v); setError(undefined); }} placeholder={PRESETS[provider].placeholder} autoComplete="email" autoFocus required disabled={busy} />
      <BasedField label="App password" type="password" value={password} onChange={(v) => { setPassword(v); setError(undefined); }} autoComplete="off" required disabled={busy} {...(error ? { error } : {})} />
    </ConnectionForm>
  );
}

/** Angebote „iCloud“ und „Fastmail“: Mail und Kalender mit einer Anmeldung. Die Zeilen kommen aus Mail und CalDAV. */
export function accountConnectionSource(): ConnectionSource {
  return {
    id: "accounts",
    subscribe: () => () => undefined,
    getVersion: () => 0,
    items: () => [],
    offers: () => [
      { id: "account:icloud", group: "accounts", name: "iCloud", purpose: "Mail and calendars from your Apple account with one app password. Read and write.", icon: "mail", access: "write", how: "App password", keywords: ["icloud", "apple", "mail", "calendar", "caldav", "imap", "me.com"], Form: (p) => <AccountForm provider="icloud" {...p} /> },
      { id: "account:fastmail", group: "accounts", name: "Fastmail", purpose: "Mail and calendars from Fastmail with one app password. Read and write.", icon: "mail", access: "write", how: "App password", keywords: ["fastmail", "mail", "calendar", "caldav", "imap"], Form: (p) => <AccountForm provider="fastmail" {...p} /> },
    ] satisfies ConnectionOffer[],
  };
}
