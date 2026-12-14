// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Plan „Based benutzbar machen“, Etappe 2 (12.12.2026): ein Konto je Anbieter. Mac-Test: das iCloud-App-Passwort
// musste für Mail (Bereich Mail) und Kalender (Connections) getrennt eingetragen werden. Hier gibt man es einmal ein;
// der Server legt alles an, was derselbe Login öffnet (`POST /accounts/v1`, apps/server/src/accounts-routes.ts), und
// die Seite zeigt Mail und Kalender als eine Zeile (`mergeAccounts`, ./model.ts).
import { accountPlan } from "@based/brain/mail";
import { BasedField } from "@based/ui/astryx";
import { useState } from "react";
import { caldavStore } from "../calendar/caldav.js";
import { ConnectionForm } from "./builtin.js";
import { addAccount, addedMessage } from "./linkedAccounts.js";
import { serverLabel } from "./model.js";
import type { ConnectionOffer, ConnectionSource } from "./sources.js";

export { addAccount, addedMessage, type AddAccountResult } from "./linkedAccounts.js";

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
      { id: "account:icloud", group: "accounts", name: "iCloud", purpose: "Mail, calendars and contacts from your Apple account with one app password. Read and write.", icon: "mail", access: "write", how: "App password", keywords: ["icloud", "apple", "mail", "calendar", "caldav", "imap", "me.com", "contacts", "carddav"], Form: (p) => <AccountForm provider="icloud" {...p} /> },
      { id: "account:fastmail", group: "accounts", name: "Fastmail", purpose: "Mail and calendars from Fastmail with one app password. Read and write.", icon: "mail", access: "write", how: "App password", keywords: ["fastmail", "mail", "calendar", "caldav", "imap"], Form: (p) => <AccountForm provider="fastmail" {...p} /> },
    ] satisfies ConnectionOffer[],
  };
}
