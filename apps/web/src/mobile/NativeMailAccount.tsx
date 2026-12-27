// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail-Konto verbinden und ändern in der iPhone-App: dieselben Felder, Prüfungen und Texte wie im Browser (`useAccountForm`,
// `useGoogleMailForm`), gezeichnet von FormSheet.swift. Passwort und Client-Secret gehen nur in eine Richtung: Die Hülle
// meldet, was getippt wird, und bekommt den Wert nie zurück.
import { MAIL_PROVIDERS, type MailAccount } from "@based/brain/mail";
import { BasedConfirm } from "@based/ui/astryx";
import { useState, useSyncExternalStore } from "react";
import { serverPlace } from "../connections/model.js";
import { useAccountForm } from "../mail/AccountForm.js";
import { useGoogleMailForm } from "../mail/GoogleMailForm.js";
import type { AccountDialog, MailStore } from "../mail/store.js";
import { useNativeForm, type NativeItem } from "./nativeForm.js";
import { openOutside } from "./signInSheet.js";

type Field = Extract<NativeItem, { kind: "text" }>;
/** Ein Feld, dessen Inhalt die Hülle nie zurückbekommt. */
const secretField = (field: Omit<Field, "kind" | "keys" | "value">): Field => ({ kind: "text", keys: "secret", value: "", ...field });
const words = (id: string, label: string) => ({ kind: "words" as const, id, label, tone: "quiet" as const });
const problem = (text: string | undefined) => (text ? { problem: text } : {});

const ANY = "any";
const PROVIDERS = [{ id: ANY, label: "Detect from address" }, ...MAIL_PROVIDERS.filter((p) => p.imap && p.smtp).map((p) => ({ id: p.provider, label: p.provider }))];
const SECURITY = [{ id: "tls", label: "TLS" }, { id: "starttls", label: "STARTTLS" }];

export function NativeMailAccount({ dialog, accounts, store }: { dialog: AccountDialog; accounts: readonly MailAccount[]; store: MailStore }) {
  const account = dialog.mode === "edit" ? accounts.find((a) => a.id === dialog.id) : undefined;
  return dialog.mode === "edit" && !account ? null : <Form key={account?.id ?? "new"} account={account} store={store} />;
}

function Form({ account, store }: { account: MailAccount | undefined; store: MailStore }) {
  const close = () => store.showAccountDialog(undefined);
  const done = (text?: string) => { close(); if (text) store.notify(text); };
  const f = useAccountForm({ account, onDone: done }), [removing, setRemoving] = useState(false), [leaving, setLeaving] = useState(false);
  const { step, errors, busy, email, imap, smtp } = f, second = step === 2, dirty = account ? f.changed : !!email.trim();
  const server = (id: "imap" | "smtp", label: string, value: typeof imap) => ({ id, title: label, items: [
    { kind: "text", id: id + "-host", label: label + " server", named: true, keys: "url", value: value.host, placeholder: id + ".example.com", ...problem(errors[id]) },
    { kind: "text", id: id + "-port", label: "Port", named: true, keys: "number", value: value.port },
    { kind: "pick", id: id + "-security", label: "Security", value: value.secure ? "tls" : "starttls", choices: SECURITY },
  ] satisfies NativeItem[] });
  const own = second && !f.google, link = own ? f.preset?.appPassword : undefined;
  const failed = errors.form ?? f.reconnect;
  // Die Signatur liegt über diesem Formular, wie die Anmeldung bei Google: Danach steht hier noch, was geändert war.
  const signature = useSyncExternalStore(store.subscribe, () => store.getState().signatureDialog);
  useNativeForm(f.signIn || signature !== undefined ? undefined : {
    // Der zweite Schritt ist ein neues Blatt: Das Passwortfeld bekommt die Tastatur.
    id: account ? "account:" + account.id : "account:" + step, title: account ? "Edit " + account.name : "Add email account", close: "Cancel",
    save: { label: f.action }, ...(busy ? { busy: true as const } : {}), ...(failed ? { error: failed } : {}), ...(dirty ? { dirty: true as const } : {}),
    sections: [
      { id: "address", ...(f.target ? { note: `Mail and credentials are stored on ${serverPlace(f.target)}.` } : {}), items: [
        { kind: "text", id: "email", label: "Email address", keys: "email", fills: "username", value: email, placeholder: "you@example.com", ...(account ? { disabled: true as const } : { focus: true as const }), ...problem(errors.email) },
        ...(second ? [] : [{ kind: "pick" as const, id: "provider", label: "Provider", value: f.provider ?? ANY, choices: PROVIDERS }]),
      ] },
      ...(f.offerGoogle ? [{ id: "google", items: [{ kind: "button" as const, id: "google", label: f.googleLabel }] }] : []),
      ...(own ? [{ id: "password", note: [f.passwordHint, f.note].filter(Boolean).join(" "), items: [
        secretField({ id: "password", label: f.secret, fills: "password", ...(f.password ? { filled: true as const } : {}), ...(account ? {} : { focus: true as const }), ...problem(errors.password) }),
        ...(link ? [{ kind: "info" as const, id: "app-password", label: "Open in browser", value: link.label, link: true as const }] : []),
      ] }] : []),
      ...(second ? [{ id: "sender", items: [
        { kind: "text" as const, id: "name", label: "Your name", named: true as const, fills: "name" as const, value: f.senderName, placeholder: "Sender name (optional)" },
        ...(account ? [{ kind: "button" as const, id: "signature", label: "Signature…", detail: f.signature }] : []),
      ] }] : []),
      ...(own ? [
        { id: "server", title: "Server settings", fold: "settings", open: f.settingsOpen, ...(f.settingsOpen ? {} : { count: imap.host || "No IMAP server yet" }), items: !f.settingsOpen ? [] : [
          { kind: "text" as const, id: "user", label: "User name", named: true as const, keys: "email" as const, value: f.user, placeholder: email.trim() || "Email address", ...problem(errors.user) },
        ] },
        ...(f.settingsOpen ? [server("imap", "IMAP", imap), server("smtp", "SMTP", smtp)] : []),
      ] : []),
      ...(account ? [{ id: "end", items: [{ kind: "button" as const, id: "remove", label: "Remove account", role: "danger" as const }] }] : []),
    ],
  }, {
    set: (id, given) => {
      const value = String(given);
      if (id === "email") { f.setEmail(value); if (errors.email) f.setErrors({}); }
      else if (id === "provider") f.setProvider(value === ANY ? undefined : value);
      else if (id === "password") { f.setPassword(value); if (errors.password) f.setErrors({}); }
      else if (id === "name") f.setSenderName(value);
      else if (id === "user") f.setUser(value);
      else if (id === "imap-host") f.setImap({ ...imap, host: value });
      else if (id === "imap-port") f.setImap({ ...imap, port: value });
      else if (id === "imap-security") f.setImap({ ...imap, secure: value === "tls" });
      else if (id === "smtp-host") f.setSmtp({ ...smtp, host: value });
      else if (id === "smtp-port") f.setSmtp({ ...smtp, port: value });
      else if (id === "smtp-security") f.setSmtp({ ...smtp, secure: value === "tls" });
    },
    // Wie im Browser: Eine andere Adresse belegt die Serverdaten neu, sobald ihr Feld verlassen ist.
    leave: (id) => { if (id === "email" && !account && second && f.valid) f.applyEmail(); },
    press: (id) => {
      if (id === "google") { f.setPassword(""); f.setSignIn(true); }
      else if (id === "app-password" && link) openOutside(link.url);
      else if (id === "signature" && account) { if (!f.changed) close(); store.showSignatureDialog(account.id); }
      else if (id === "settings") f.setSettingsOpen(!f.settingsOpen);
      else if (id === "remove") setRemoving(true);
    },
    save: f.submit, asks: true, close: () => { if (!dirty) close(); else if (!leaving) setLeaving(true); },
  });
  return <>
    {f.signIn ? <NativeGoogleMail accountID={account?.id} email={f.valid ? email.trim() : undefined} target={f.target} onBack={() => f.setSignIn(false)} onDone={done} /> : null}
    <BasedConfirm open={leaving} onClose={() => setLeaving(false)} title={account ? "Discard your changes?" : "Discard this account?"} actionLabel="Discard"
      description={account ? "The account stays as it was saved last." : "Nothing is connected yet."} onConfirm={close} />
    {account ? <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${account.name}?`} actionLabel="Remove account"
      description="This deletes scheduled messages and local copies for this account. Mail at your provider stays intact."
      onConfirm={async () => {
        // Misslingt es, gibt es das Konto noch: Das Blatt bleibt und sagt, warum.
        try { await store.removeAccount(account.id); } catch (e) { f.setErrors({ form: e instanceof Error ? e.message : String(e) }); return; }
        close();
      }} /> : null}
  </>;
}

const CLOUD = { client: "https://console.cloud.google.com/auth/clients", contacts: "https://console.cloud.google.com/apis/library/people.googleapis.com", calendar: "https://console.cloud.google.com/apis/library/caldav.googleapis.com" };

/** „Sign in with Google“: was die Anmeldung mitbringt, beim ersten Mal auch der eigene Google-Client. */
function NativeGoogleMail({ onBack, ...props }: Parameters<typeof useGoogleMailForm>[0] & { onBack: () => void }) {
  const f = useGoogleMailForm(props), { server, busy, contacts, calendar, workspace, words: say } = f;
  const apis = [...(contacts ? ["People API"] : []), ...(calendar ? ["CalDAV API"] : [])];
  useNativeForm({
    id: "google", title: "Sign in with Google", close: busy ? "Cancel sign-in" : "Back",
    // Während der Anmeldung bleibt „Cancel sign-in“ frei; der Knopf rechts kommt danach wieder.
    ...(busy ? { busy: true as const } : { save: { label: "Continue", ...(f.ready ? {} : { disabled: true as const }) } }), ...(f.failure ? { error: f.failure } : {}),
    sections: [
      ...(busy ? [{ id: "wait", items: [words("wait", "Finish signing in with Google to verify the account.")] }] : !server && !f.failure ? [{ id: "wait", items: [words("wait", "Checking your Based server…")] }] : []),
      ...(server ? [{ id: "access", items: [
        ...(say.calendar ? [words("calendar-only", say.calendar)] : []), words("full", say.access ?? ""),
        contacts === undefined ? words("gmail-only", say.gmailOnly) : { kind: "toggle" as const, id: "contacts", label: "Include Google Contacts", detail: say.contacts, on: contacts },
        ...(calendar === undefined ? [] : [{ kind: "toggle" as const, id: "calendar", label: "Include Google Calendar", detail: say.withCalendar, on: calendar }]),
        ...(workspace ? [{ kind: "toggle" as const, id: "tools", label: "Include Workspace chat tools", detail: say.withTools, on: f.showTools }] : []),
      ] }] : []),
      ...(server && workspace && f.showTools ? [{ id: "services", title: "Tools with Gmail", note: say.tools, items: f.services.map((s) => ({ kind: "toggle" as const, id: "service:" + s.id, label: s.label, detail: s.detail, on: workspace.includes(s.id) })) }] : []),
      ...(server && f.ask ? [
        { id: "client", title: "Google client", note: `Create a web client in Google Cloud${apis.length ? " and enable " + apis.join(" and ") : ""}.`, items: [
          { kind: "text" as const, id: "client-id", label: "Web client ID", keys: "url" as const, value: f.clientID, ...problem(f.problem) },
          secretField({ id: "client-secret", label: "Client secret" }),
        ] },
        { id: "setup", note: "Open Google Cloud, create the web client with the redirect URI and paste its ID and secret above. The setup prompt lets an AI on your computer guide you instead.", items: [
          { kind: "info" as const, id: "open:client", label: "Open in browser", value: "Google Cloud", link: true as const },
          ...(contacts ? [{ kind: "info" as const, id: "open:contacts", label: "Open in browser", value: "People API", link: true as const }] : []),
          ...(calendar ? [{ kind: "info" as const, id: "open:calendar", label: "Open in browser", value: "CalDAV API", link: true as const }] : []),
          { kind: "button" as const, id: "copy-uri", label: "Copy redirect URI", detail: f.redirect },
          { kind: "button" as const, id: "copy-prompt", label: "Copy setup prompt" },
        ] },
      ] : []),
      ...(server && f.configured ? [{ id: "other", items: [{ kind: "button" as const, id: "manual", label: f.manual ? "Use configured client" : "Use a different Google client" }] }] : []),
    ],
  }, {
    set: (id, value) => {
      if (id === "contacts") f.setContacts(value === true);
      else if (id === "calendar") f.setCalendar(value === true);
      else if (id === "tools") f.chooseTools(value === true);
      else if (id === "client-id") f.setClientID(String(value));
      else if (id === "client-secret") f.setSecret(String(value));
      else if (id.startsWith("service:") && workspace) { const service = id.slice(8); f.setWorkspace(value === true ? [...workspace, service] : workspace.filter((x) => x !== service)); }
    },
    press: (id) => {
      if (id === "copy-uri") return { copy: f.redirect };
      if (id === "copy-prompt") return { copy: f.setup() };
      if (id === "manual") f.setManual(!f.manual);
      else if (id.startsWith("open:")) openOutside(CLOUD[id.slice(5) as keyof typeof CLOUD]);
    },
    save: f.signIn, close: () => { f.stop(); onBack(); },
  });
  return null;
}
