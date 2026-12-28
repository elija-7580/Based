// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Anmeldung des eigenen Kontos absichern (24.12.2026): zweiter Faktor an und aus, neue Codes, Firmen-Login verbinden.
// Ein Baustein für alle Rollen: Besitzer und Admin im Menü „Based account“ (AccountGroup.tsx), Mitglieder im Menü
// „Your account“ (MemberAccount.tsx).
import { BasedButton, BasedDialog, BasedField, type BasedMenuItem } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useCompanySignIn } from "../../components/CompanySignIn.js";
import { useSecondFactor } from "../../components/SecondFactor.js";
import { companySelf, disconnectCompany, startCompanyConnect, type CompanySelf } from "../../shell/companySignIn.js";
import { copyText } from "../../shell/copyText.js";
import { confirmTwoFactor, dueDay, newTwoFactorCodes, readableSecret, startTwoFactor, stopTwoFactor, twoFactorState, type TwoFactorState } from "../../shell/twoFactor.js";
import type { SyncConfig } from "../../worker/protocol.js";
import "../pairing.css";
import { Snippet } from "./parts.js";

/** Kennung einer Anmeldung: Server und Token. */
export const sessionKey = (server: SyncConfig): string => server.url + "\n" + server.token;

/** Der Besitzer hat keine Frist: er wird nie ausgesperrt. */
const dueText = (two: TwoFactorState) => (two.deadline ? `Required by ${dueDay(two.deadline)}` : "Required for everyone in this workspace");

type Step = "on" | "scan" | "off" | "codes" | "connect" | "disconnect";

/** Kopieren ging nicht: der Text steht markierbar darüber. */
export const CopyFailed = ({ what }: { what: string }) => <p role="alert" className="dialog-error">Couldn’t copy. Select the {what} above and copy it yourself.</p>;

/** Abmelden ging nicht: der Server lässt dieses Gerät weiter hinein, also bleibt es auch hier angemeldet. */
export function SignOutFailed({ error, onClose, onRetry }: { error: string; onClose: () => void; onRetry: () => void }) {
  return (
    <BasedDialog open onClose={onClose} title="You are still signed in" testID="sign-out-failed"
      actions={<>
        <BasedButton label="Close" variant="ghost" onClick={onClose} />
        <BasedButton label="Try again" variant="primary" onClick={onRetry} />
      </>}>
      <p role="alert" className="dialog-error">{error}</p>
    </BasedDialog>
  );
}

/** Wiederherstellungs-Codes gibt es nur einmal zu sehen: der Dialog schließt allein über „I saved them“. */
export function RecoveryCodes({ codes, twoFactor, onClose }: { codes: string[]; twoFactor: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState<boolean>();
  return (
    <BasedDialog open form required onClose={onClose} title="Save your recovery codes" testID="account-codes"
      subtitle={twoFactor
        ? "If you lose your phone, enter one of these codes instead of the one from the app. Each code works once. Older codes no longer work. They are shown only now."
        : "If you forget your password, one of these codes lets you set a new one. Each code works once. They are shown only now."}
      actions={<>
        <BasedButton label={copied ? "Copied" : "Copy codes"} onClick={() => void copyText(codes.join("\n")).then(setCopied)} />
        <BasedButton label="I saved them" variant="primary" onClick={onClose} />
      </>}>
      <Snippet testID="account-codes-list">{codes.join("\n")}</Snippet>
      {copied === false ? <CopyFailed what="codes" /> : null}
    </BasedDialog>
  );
}

/** Der QR-Rechner (~20 kB) kommt erst hier. Ohne Bild bleibt der Schlüssel zum Abtippen. */
export const setupImage = (uri: string): Promise<string | undefined> => import("../../shell/qr.js").then((qr) => qr.qrDataURL(uri)).catch(() => undefined);

/** QR und Schlüssel für die Authenticator-App, dazu der erste Code. Auch beim Anmelden (TwoFactorSetup.tsx). */
export function ScanSetup({ secret, qr, subtitle, action, code, onCode, busy, error, onClose, onSubmit }: { secret: string; qr: string | undefined; subtitle?: string; action: string; code: string; onCode: (code: string) => void; busy: boolean; error: string; onClose: () => void; onSubmit: () => void }) {
  return (
    <BasedDialog open form busy={busy} onClose={onClose} onSubmit={onSubmit} title="Scan this with your authenticator app" testID="security-scan" width={520}
      subtitle={subtitle ?? "Use the app you already have, for example Apple Passwords, Google Authenticator or 1Password. Then enter the six digits it shows."}
      actions={<>
        <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={onClose} />
        <BasedButton label={action} variant="primary" busy={busy} disabled={!code.trim()} onClick={onSubmit} keys="Mod+Enter" />
      </>}>
      <div className="security-scan">
        {qr ? <img className="tailnet-qr security-qr" src={qr} alt="Setup code for your authenticator app" width={176} height={176} /> : null}
        <div>
          <Snippet testID="security-secret">{readableSecret(secret)}</Snippet>
          <BasedField label="Code" autoComplete="one-time-code" inputMode="numeric" autoFocus value={code} onChange={onCode} disabled={busy} placeholder="123456" onEnter={onSubmit} hint="No camera? Type the key above into the app." />
        </div>
      </div>
      {error ? <p role="alert" className="dialog-error">{error}</p> : null}
    </BasedDialog>
  );
}

export interface SignInSecurity {
  /** Ist der zweite Faktor Pflicht und fehlt hier noch: bis wann, und der Weg dorthin. */
  due: { text: string; /** „Jan 11“ */ day?: string; start: () => void } | undefined;
  two: TwoFactorState | undefined;
  company: CompanySelf | undefined;
  items: BasedMenuItem[];
  dialogs: ReactNode;
}

/** `ownCodes`: der Besitzer hat für neue Codes schon einen eigenen Eintrag. `onChanged`: Stand des Kontos neu laden.
 *  `revision`: zählt hoch, wenn der Besitzer den Firmen-Login ändert; „Connect …“ erscheint dann ohne Neuladen. */
export function useSignInSecurity(server: SyncConfig, { ownCodes = false, onChanged, revision = 0 }: { ownCodes?: boolean; onChanged?: () => void; revision?: number } = {}): SignInSecurity {
  const [two, setTwo] = useState<TwoFactorState>();
  const [company, setCompany] = useState<CompanySelf>();
  const [unread, setUnread] = useState(false);
  const [step, setStep] = useState<Step>();
  const [current, setCurrent] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string | undefined }>();
  const [codes, setCodes] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const second = useSecondFactor();

  const latest = useRef(server);
  latest.current = server;
  // Dialoge, Passwort, Code und Einrichtung gehören zu einer Anmeldung. Wechselt sie, fängt alles leer an.
  // Nur schon ausgestellte Wiederherstellungs-Codes bleiben stehen: es gibt sie dieses eine Mal zu sehen, die alten gelten nicht mehr.
  const session = sessionKey(server);
  const [owner, setOwner] = useState(session);
  if (owner !== session) {
    setOwner(session);
    setTwo(undefined);
    setCompany(undefined);
    setUnread(false);
    setStep(undefined);
    setCurrent("");
    setCode("");
    setSetup(undefined);
    setBusy(false);
    setError("");
    second.reset();
  }
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    const from = latest.current;
    const [t, c] = await Promise.allSettled([twoFactorState(from), companySelf(from)]);
    if (mine !== asked.current || sessionKey(latest.current) !== sessionKey(from)) return;
    setTwo(t.status === "fulfilled" ? t.value : undefined);
    setCompany(c.status === "fulfilled" ? c.value : undefined);
    setUnread(t.status === "rejected" || c.status === "rejected");
  }, [server.url, server.token]);
  useEffect(() => { void load(); }, [load, revision]);
  const changed = async () => { await load(); onChanged?.(); };

  const browser = useCompanySignIn(async () => { setStep(undefined); await changed(); });
  const { cancel } = browser;
  const stop = useRef(cancel);
  stop.current = cancel;
  useEffect(() => () => stop.current(), [session]);
  const open = (next: Step) => { setStep(next); setCurrent(""); setCode(""); setError(""); second.reset(); browser.cancel(); };
  const close = () => { if (!busy && !browser.busy) { browser.cancel(); setStep(undefined); setSetup(undefined); } };
  /** `work` fragt den Server und gibt zurück, was danach zu tun ist; nach einem Wechsel der Anmeldung geschieht das nicht mehr. */
  const run = async (work: () => Promise<() => void | Promise<void>>, fallback: string) => {
    if (busy) return;
    const mine = () => sessionKey(latest.current) === session;
    setBusy(true);
    setError("");
    try { const then = await work(); if (mine()) await then(); }
    catch (e) { if (mine()) setError(second.explain(e, fallback)); }
    finally { if (mine()) setBusy(false); }
  };
  const name = company?.label ?? "your company";
  const submit = () => {
    if (step === "scan") return void run(async () => { const r = await confirmTwoFactor(server, code); setCodes(r.recoveryCodes); return async () => { setStep(undefined); setSetup(undefined); await changed(); }; }, "Could not turn on two-step sign-in.");
    if (!current || second.missing) return;
    if (step === "on") return void run(async () => {
      const next = await startTwoFactor(server, current, second.value), qr = await setupImage(next.uri);
      return () => { setSetup({ ...next, qr }); setStep("scan"); setCurrent(""); };
    }, "Could not start the setup.");
    if (step === "off") return void run(async () => { await stopTwoFactor(server, current, second.value); return async () => { setStep(undefined); await changed(); }; }, "Could not turn off two-step sign-in.");
    if (step === "codes") return void run(async () => { const r = await newTwoFactorCodes(server, current, second.value); setCodes(r.recoveryCodes); return async () => { setStep(undefined); await changed(); }; }, "Could not create recovery codes.");
    if (step === "disconnect") return void run(async () => { await disconnectCompany(server, current, second.value); return async () => { setStep(undefined); await changed(); }; }, "Could not disconnect the company sign-in.");
    if (step === "connect" && !browser.waiting) {
      setError("");
      browser.start(server.url, () => startCompanyConnect(server, current, second.value), (e) => setError(second.explain(e, "Could not start the company sign-in.")));
    }
  };

  // Wer nur den Firmen-Login hat, kennt kein Passwort hier: der zweite Schritt ist dort Sache der Firma.
  const items: BasedMenuItem[] = company?.only ? [] : [
    ...(!two?.available ? [] : two.enabled ? [
      ...(ownCodes ? [] : [{ label: "New recovery codes…", description: `${two.recoveryCodes ?? 0} left`, onSelect: () => open("codes") }]),
      ...(two.required ? [] : [{ label: "Turn off two-step sign-in…", description: "On: password and a code", onSelect: () => open("off") }]),
    ] : [{ label: "Turn on two-step sign-in…", description: two.required ? dueText(two) : "Password and a code from your phone", onSelect: () => open("on") }]),
    ...(!company?.configured || !company.account ? [] : company.connected
      ? [{ label: `Disconnect ${name}…`, ...(company.email ? { description: company.email } : {}), onSelect: () => open("disconnect") }]
      : [{ label: `Connect ${name}…`, description: "Sign in with your company account", onSelect: () => open("connect") }]),
    ...(unread ? [{ label: "Reload sign-in options", description: "Could not be loaded", onSelect: () => void load() }] : []),
  ];
  const texts: Record<Exclude<Step, "scan">, { title: string; subtitle: string; action: string }> = {
    on: { title: "Turn on two-step sign-in", subtitle: "After your password, Based also asks for a code from an authenticator app on your phone. Enter your password to start.", action: "Continue" },
    off: { title: "Turn off two-step sign-in?", subtitle: "After that, your password alone is enough to sign in.", action: "Turn off" },
    codes: { title: "New recovery codes", subtitle: "Your old codes stop working. Enter your password to continue.", action: "Create codes" },
    connect: { title: `Connect ${name}`, subtitle: "You sign in there once. After that you can use your company account to sign in here.", action: "Continue" },
    disconnect: { title: `Disconnect ${name}?`, subtitle: "You then sign in with your email and password again.", action: "Disconnect" },
  };
  const shown = step && step !== "scan" ? texts[step] : undefined;
  const waiting = busy || browser.busy;

  return {
    two, company, items,
    due: two?.available && two.required && !two.enabled && !company?.only ? { text: dueText(two), ...(two.deadline ? { day: dueDay(two.deadline, false) } : {}), start: () => open("on") } : undefined,
    dialogs: <>
      {shown ? (
        <BasedDialog open form busy={waiting} onClose={close} onSubmit={submit} title={shown.title} subtitle={shown.subtitle} testID="security-dialog"
          actions={<>
            <BasedButton label="Cancel" variant="ghost" disabled={waiting} onClick={close} />
            {browser.waiting ? null : <BasedButton label={shown.action} variant={step === "off" ? "danger" : "primary"} busy={waiting} disabled={!current || second.missing} onClick={submit} keys="Mod+Enter" />}
          </>}>
          {browser.waiting ? browser.panel() : <>
            <BasedField label="Password" type="password" autoComplete="current-password" autoFocus value={current} onChange={setCurrent} disabled={waiting} onEnter={submit} />
            {second.field({ disabled: waiting, onEnter: submit })}
          </>}
          {error || browser.error ? <p role="alert" className="dialog-error">{error || browser.error}</p> : null}
        </BasedDialog>
      ) : null}
      {step === "scan" && setup ? <ScanSetup {...setup} action="Turn on" code={code} onCode={setCode} busy={busy} error={error} onClose={close} onSubmit={submit} /> : null}
      {codes ? <RecoveryCodes codes={codes} twoFactor onClose={() => setCodes(undefined)} /> : null}
    </>,
  };
}
