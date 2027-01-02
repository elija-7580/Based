// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail-Konto verbinden oder ändern: der Inhalt des Dialogs „Add email account“ (Mail-Bereich und, sobald es sie gibt,
// die Seite „Connections“). Zuerst die Adresse; kennt Based den Anbieter, sind die Serverdaten gesetzt und bleiben
// zugeklappt. Gmail kann auch über Google angemeldet werden, ein App-Passwort bleibt möglich.
// Geprüft wird die Anmeldung vom Server (`addAccount`); lehnt er ab, steht der Grund am betroffenen Feld.
import { accountPlan, guessMailSettings, hasSignature, invalidAddresses, mailPreset, mailProviderPreset, parseAddressList, type MailAccount, type MailAccountInput, type MailAccountPatch, type MailPreset, type MailServerSettings } from "@based/brain/mail";
import { BasedButton, BasedField, BasedPicker } from "@based/ui/astryx";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { caldavStore } from "../calendar/caldavStore.js";
import { addAccount, addedMessage, missingCalendar, renewCalendar } from "../connections/linkedAccounts.js";
import { serverPlace } from "../connections/model.js";
import { GoogleMailForm } from "./GoogleMailForm.js";
import { supportsGmailLabels } from "./gmail.js";
import { errorField, mailStore } from "./store.js";

export interface AccountFormProps {
  /** Vorhandenes Konto ändern (Passwort dann nur, wenn es sich geändert hat). */
  account?: MailAccount | undefined;
  onDone: (message?: string) => void;
  onCancel?: (() => void) | undefined;
  /** Öffnet den Dialog für die Signatur (nur bei einem vorhandenen Konto). */
  onSignature?: (() => void) | undefined;
  /** Weitere Knöpfe links in der Aktionszeile (z. B. „Remove account“ im Mail-Bereich). */
  extraActions?: ReactNode;
  /** Anbieter aus `MAIL_PROVIDERS` („Infomaniak“): seine Serverdaten gelten auch für Adressen auf eigener Domain. */
  provider?: string | undefined;
}

type FieldName = "email" | "user" | "password" | "imap" | "smtp" | "form";
interface ServerText { host: string; port: string; secure: boolean }

const NO_SIGNATURE = "None yet";
const toText = (s: MailServerSettings): ServerText => ({ host: s.host, port: String(s.port), secure: s.secure });
const SECURITY = [{ id: "tls", label: "TLS" }, { id: "starttls", label: "STARTTLS" }] as const;
const validEmail = (v: string) => invalidAddresses(v).length === 0 && parseAddressList(v).length === 1;

/** Serverdaten aus dem Formular; `undefined` mit dem Grund, wenn etwas fehlt. */
function readServer(s: ServerText, what: string): { value?: MailServerSettings; problem?: string } {
  const host = s.host.trim();
  const port = Number(s.port);
  if (!host) return { problem: `Enter the ${what} server.` };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { problem: `Enter the ${what} port as a number, for example ${what === "IMAP" ? "993" : "465"}.` };
  return { value: { host, port, secure: s.secure } };
}

/** Zustand, Prüfung und Verbinden des Formulars: dasselbe im Browser und als Blatt der iPhone-App (mobile/NativeMailAccount.tsx). */
export function useAccountForm({ account, onDone, provider: given }: Pick<AccountFormProps, "account" | "onDone" | "provider">) {
  const [provider, setProvider] = useState(given);
  const editing = !!account;
  const google = account?.auth === "google";
  const [signIn, setSignIn] = useState(false);
  const [target] = useState(() => mailStore().serverURL());
  const [email, setEmail] = useState(account?.email ?? "");
  const [password, setPassword] = useState("");
  const [senderName, setSenderName] = useState(account?.senderName ?? "");
  const [user, setUser] = useState(account && account.user !== account.email ? account.user : "");
  const [imap, setImap] = useState<ServerText>(account ? toText(account.imap) : { host: "", port: "993", secure: true });
  const [smtp, setSmtp] = useState<ServerText>(account ? toText(account.smtp) : { host: "", port: "465", secure: true });
  /** Schritt 2 (Passwort, Serverdaten) ist sichtbar. */
  const [step, setStep] = useState<1 | 2>(editing ? 2 : 1);
  const [preset, setPreset] = useState<MailPreset | undefined>(() => (account ? mailPreset(account.email) : undefined));
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Für welche Adresse die Serverdaten zuletzt vorbelegt wurden – eigene Eingaben überschreibt nur eine neue Adresse. */
  const [filledFor, setFilledFor] = useState(account?.email ?? "");
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [busy, setBusy] = useState(false);

  /** Name des Passwortfelds: so, wie der Anbieter es nennt. */
  const secret = preset?.appPassword ? preset.appPassword.name ?? "App password" : "Password";

  /** Adresse steht: Anbieter nachschlagen und die Serverdaten vorbelegen. */
  const applyEmail = (): "same" | "moved" | false => {
    const value = email.trim();
    if (!validEmail(value)) {
      setErrors({ email: value ? "That does not look like an email address." : "Enter your email address." });
      return false;
    }
    setErrors({});
    const moved = value !== filledFor;
    if (moved) {
      // Andere Domain, anderer Anbieter: Passwort und Benutzername gehören dem vorigen und gehen nicht an den neuen Server.
      const domain = (v: string) => v.slice(v.lastIndexOf("@") + 1).toLowerCase();
      if (filledFor && domain(filledFor) !== domain(value)) { setPassword(""); setUser(""); }
      // Bekannte Domain zuerst; sonst der gewählte Anbieter (eigene Domain bei Infomaniak) statt der Vermutung imap.<domain>.
      const chosen = provider ? mailProviderPreset(provider) : undefined;
      const p = mailPreset(value) ?? chosen;
      const guess = p?.imap && p.smtp ? { imap: p.imap, smtp: p.smtp } : guessMailSettings(value);
      setPreset(p);
      setImap(toText(guess.imap));
      setSmtp(toText(guess.smtp));
      setFilledFor(value);
      // Bekannter Anbieter mit festen Serverdaten: zugeklappt. Sonst offen, damit man die Vermutung sieht und ändert.
      setSettingsOpen(!(p?.imap && p.smtp));
    }
    setStep(2);
    return moved ? "moved" : "same";
  };

  /** Der Kalender, den dieselbe Anmeldung mit verbindet: nur mit den vorgeschlagenen Servern und ohne eigene Angaben. Der Hinweis im Formular fragt dasselbe. */
  const calendarWith = (i: MailServerSettings | undefined, s: MailServerSettings | undefined) => {
    const plan = accountPlan(email.trim());
    const same = (a: MailServerSettings | undefined, b: MailServerSettings) => a?.host === b.host && a.port === b.port && a.secure === b.secure;
    return plan?.calendar && same(i, plan.mail.imap) && same(s, plan.mail.smtp) && !user.trim() && !senderName.trim() ? plan.calendar : undefined;
  };

  const submit = async () => {
    if (busy) return;
    if (step === 1) { applyEmail(); return; }
    // Enter direkt nach einer neuen Adresse: Die Serverdaten sind erst jetzt nachgeschlagen, dieser Aufruf kennt noch die
    // vorigen. Das Formular zeigt sie, verbunden wird mit dem nächsten Druck.
    if (!editing && applyEmail() !== "same") return;
    const i = readServer(imap, "IMAP");
    const s = readServer(smtp, "SMTP");
    const next: Partial<Record<FieldName, string>> = {};
    if (!editing && !password) next.password = preset?.appPassword ? `Enter the ${secret.toLowerCase()}.` : "Enter the password.";
    if (i.problem) next.imap = i.problem;
    if (s.problem) next.smtp = s.problem;
    if (Object.keys(next).length || !i.value || !s.value) {
      setErrors(next);
      if (next.imap || next.smtp) setSettingsOpen(true);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      if (target !== mailStore().serverURL()) throw new Error("The mail server changed. Reopen this form before saving.");
      if (account) {
        const patch: MailAccountPatch = google ? { senderName: senderName.trim() } : { senderName: senderName.trim(), user: user.trim() || account.email, imap: i.value, smtp: s.value, ...(password ? { password } : {}) };
        await mailStore().updateAccount(account.id, patch);
        const calendar = !google && password ? await renewCalendar(i.value.host, [account.email, user.trim()], password) : "";
        onDone(`Saved ${account.name}.${calendar ? ` ${calendar}` : ""}`);
      } else {
        // iCloud, Fastmail: derselbe Login öffnet auch den Kalender. Mit den vorgeschlagenen Serverdaten geht das Konto
        // denselben Weg wie in Connections (eine Anmeldung für Mail und Kalender, F19); eigene Angaben bleiben bei Mail allein.
        if (calendarWith(i.value, s.value)) {
          onDone(addedMessage(await addAccount({ email: email.trim(), password, provider: "auto" })));
          return;
        }
        const input: MailAccountInput = { email: email.trim(), password, imap: i.value, smtp: s.value, ...(senderName.trim() ? { senderName: senderName.trim() } : {}), ...(user.trim() ? { user: user.trim() } : {}) };
        const added = await mailStore().addAccount(input);
        onDone(`Connected ${added.email}.`);
      }
    } catch (e) {
      const field: FieldName = errorField(e) ?? "form";
      setErrors({ [field]: e instanceof Error ? e.message : String(e) });
      if (field === "imap" || field === "smtp" || field === "user") setSettingsOpen(true);
      setBusy(false);
    }
  };

  /** Am vorhandenen Konto ist etwas geändert und noch nicht gesichert. */
  const sameServer = (a: ServerText, b: ServerText) => a.host === b.host && a.port === b.port && a.secure === b.secure;
  const changed = !!account && (senderName !== (account.senderName ?? "") || user !== (account.user !== account.email ? account.user : "") || password !== "" || !sameServer(imap, toText(account.imap)) || !sameServer(smtp, toText(account.smtp)));
  /** Kalender, den dieselbe Anmeldung mit verbindet (iCloud, Fastmail) – nur beim Anlegen. */
  const linkedCalendar = !editing && step === 2 ? calendarWith(readServer(imap, "IMAP").value, readServer(smtp, "SMTP").value) : undefined;
  /** Am vorhandenen Konto fehlt der Kalender desselben Anbieters: ein hier eingetragenes Passwort verbindet ihn mit. */
  useSyncExternalStore(caldavStore().subscribe, caldavStore().getState);
  const missing = account && !google ? missingCalendar(account.imap.host, [account.email, account.user]) : undefined;
  const offerGoogle = account ? supportsGmailLabels(account) && account.user.toLowerCase() === account.email.toLowerCase()
    : step === 1 || /^(?:imap|imap4)\.(?:gmail|googlemail)\.com$/i.test(imap.host);
  return {
    editing, google, target, signIn, setSignIn, provider, setProvider, email, setEmail, valid: validEmail(email.trim()), password, setPassword, senderName, setSenderName, user, setUser, imap, setImap, smtp, setSmtp,
    step, preset, settingsOpen, setSettingsOpen, errors, setErrors, busy, changed, secret, applyEmail, submit, linkedCalendar, offerGoogle,
    googleLabel: google ? "Sign in to Gmail again" : "Sign in with Google",
    passwordHint: missing ? `Your ${missing.name} calendars are not connected yet. Enter an app password to connect them, or leave this empty to change only mail.` : editing ? "Leave empty to keep the current password." : "",
    /** Was vor dem Verbinden zu wissen ist, ohne den Link zum App-Passwort. */
    note: !preset ? "" : [
      preset.appPassword && !/(?:app(?:lication)?[- ](?:specific )?|device )password/i.test(preset.note ?? "") ? `${preset.provider} needs an app password here, not your normal password.` : "",
      preset.note ?? "", linkedCalendar ? `This also connects your ${linkedCalendar.name} calendars.` : "",
    ].filter(Boolean).join(" "),
    signature: !account ? "" : hasSignature(account.signature) ? (account.signature.html ? "HTML signature" : account.signature.text.split("\n")[0]!) : account.replySignature || account.forwardSignature ? "Custom signatures" : NO_SIGNATURE,
    reconnect: account?.state === "reconnect" ? (account.stateText ?? "This account cannot connect.") + (google ? "" : " Check the password and the server settings.") : undefined,
    action: step === 1 ? "Continue" : editing ? (busy ? "Saving…" : "Save") : busy ? "Connecting…" : "Connect",
  };
}

export function AccountForm({ account, onDone, onCancel, onSignature, extraActions, provider }: AccountFormProps) {
  const f = useAccountForm({ account, onDone, provider });
  const { editing, google, target, email, setEmail, password, setPassword, senderName, setSenderName, user, setUser, imap, setImap, smtp, setSmtp, step, preset, settingsOpen, setSettingsOpen, errors, setErrors, busy, secret, applyEmail, submit, offerGoogle } = f;
  const err = (f: FieldName) => (errors[f] ? { error: errors[f] } : {});
  const server = (label: "IMAP" | "SMTP", value: ServerText, set: (v: ServerText) => void, field: "imap" | "smtp") => (
    <div className="mail-form-server" role="group" aria-label={`${label} server`}>
      <BasedField label={`${label} server`} value={value.host} onChange={(host) => set({ ...value, host })} placeholder={label === "IMAP" ? "imap.example.com" : "smtp.example.com"} autoComplete="off" disabled={busy} {...err(field)} onEnter={() => void submit()} />
      <BasedField label="Port" value={value.port} onChange={(port) => set({ ...value, port })} inputMode="numeric" autoComplete="off" disabled={busy} onEnter={() => void submit()} />
      <BasedPicker label="Security" options={SECURITY} value={value.secure ? "tls" : "starttls"} onChange={(v) => set({ ...value, secure: v === "tls" })} />
    </div>
  );

  if (f.signIn) return <GoogleMailForm target={target} accountID={account?.id} email={f.valid ? email.trim() : undefined} onBack={() => f.setSignIn(false)} onDone={onDone} />;
  return (
    <div className="mail-form" data-testid="mail-account-form">
      <div className="mail-form-fields">
      {target && !editing ? <p className="t-desc">Mail and credentials are stored on {serverPlace(target)}.</p> : null}
      {f.reconnect ? <p className="mail-form-alert" role="alert">{f.reconnect}</p> : null}
      {/* Schritt 1 geht mit Enter oder „Continue“ weiter; danach belegt eine geänderte Adresse die Serverdaten neu.
          Eine verbundene Adresse lässt sich nicht ändern: sie steht unter dem Titel statt in einem gesperrten Feld. */}
      {editing ? null : <div onBlur={() => { if (step === 2 && f.valid) applyEmail(); }}>
        <BasedField label="Email address" type="email" value={email} onChange={(v) => { setEmail(v); if (errors.email) setErrors({}); }} placeholder="you@example.com" autoComplete="email" autoFocus disabled={busy} {...err("email")} onEnter={() => void submit()} />
      </div>}
      {offerGoogle ? <div>
        <BasedButton label={f.googleLabel} variant="secondary" disabled={busy} onClick={() => { setPassword(""); f.setSignIn(true); }} />
      </div> : null}
      {step === 2 ? (
        <>
          {!google && preset && (f.note || preset.appPassword) ? (
            <p className="t-desc mail-form-note" data-testid="mail-preset-note">
              {f.note ? f.note + " " : null}
              {preset.appPassword ? <a href={preset.appPassword.url} target="_blank" rel="noreferrer noopener">{preset.appPassword.label}</a> : null}
            </p>
          ) : null}
          {!google ? <BasedField label={secret} type="password" value={password} onChange={(v) => { setPassword(v); if (errors.password) setErrors({}); }} autoComplete={editing ? "off" : "current-password"} autoFocus={!editing} disabled={busy}
            {...(f.passwordHint ? { hint: f.passwordHint } : {})} {...err("password")} onEnter={() => void submit()} /> : null}
          <BasedField label="Your name" value={senderName} onChange={setSenderName} placeholder="Optional" autoComplete="name" disabled={busy} onEnter={() => void submit()} />
          {account && onSignature ? (
            <div className="mail-form-toggle" data-testid="mail-account-signature">
              <BasedButton label="Signature…" variant="ghost" disabled={busy} onClick={onSignature} />
              {f.signature === NO_SIGNATURE ? null : <span className="t-desc mail-form-summary">{f.signature}</span>}
            </div>
          ) : null}
          {!google ? <div className="mail-form-toggle">
            <BasedButton label={settingsOpen ? "Hide server settings" : "Server settings"} variant="ghost" onClick={() => setSettingsOpen(!settingsOpen)} />
            {!settingsOpen && imap.host ? <span className="t-desc mail-form-summary">{imap.host}</span> : null}
          </div> : null}
          {!google && settingsOpen ? (
            <div className="mail-form-settings" data-testid="mail-server-settings">
              <BasedField label="User name" value={user} onChange={setUser} placeholder={email.trim() || "Email address"} autoComplete="off" disabled={busy} {...err("user")} onEnter={() => void submit()} />
              {server("IMAP", imap, setImap, "imap")}
              {server("SMTP", smtp, setSmtp, "smtp")}
            </div>
          ) : null}
        </>
      ) : null}
      {errors.form ? <p className="mail-form-alert" role="alert">{errors.form}</p> : null}
      </div>
      <div className="mail-form-actions">
        <span className="mail-form-extra">{extraActions}</span>
        {onCancel ? <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={onCancel} /> : null}
        <BasedButton label={f.action} variant="primary" busy={busy} onClick={() => void submit()} />
      </div>
    </div>
  );
}
