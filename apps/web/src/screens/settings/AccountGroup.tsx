// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Based-Konto in Settings → Sync & server (21.12.2026): Konto anlegen, dieses Gerät anmelden, Passwort ändern,
// Wiederherstellungs-Codes, Server-Token von außen abschalten, abmelden. Heikle Schritte fragen das Passwort ab.
import { BasedButton, BasedCheck, BasedConfirm, BasedDialog, BasedField, BasedMenu } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import { accountInfo, changePassword, createAccount, newRecoveryCodes, passwordHint, setTokenAccess, signIn, signOut, type AccountInfo } from "../../shell/account.js";
import { copyText } from "../../shell/copyText.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { Row, Snippet } from "./parts.js";

type Step = "create" | "signin" | "password" | "codes" | "token-off" | "token-on" | "signout";

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export interface AccountGroupProps {
  server: SyncConfig;
  /** Dieses Gerät mit dem neuen Geräte-Token weiter verbinden (nach „Sign in“). */
  onSession: (token: string) => Promise<void>;
  /** Verbindung dieses Geräts lösen (nach „Sign out“). */
  onSignedOut: () => void;
  /** Darf dieses Gerät Geräte und Zugänge verwalten? Für die Zeilen darunter. */
  onInfo?: (info: AccountInfo | undefined) => void;
}

export function AccountGroup({ server, onSession, onSignedOut, onInfo }: AccountGroupProps) {
  const [info, setInfo] = useState<AccountInfo>();
  const [step, setStep] = useState<Step>();
  const [codes, setCodes] = useState<string[]>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [login, setLogin] = useState("");
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [others, setOthers] = useState(true);

  // Immer mit der aktuellen Verbindung fragen, und nur die jüngste Antwort gilt: nach „Sign in“ wechselt das Token,
  // eine ältere Anfrage darf den neuen Stand nicht überschreiben.
  const latest = useRef(server);
  latest.current = server;
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    const next = await accountInfo(latest.current).catch(() => undefined);
    if (mine !== asked.current) return;
    setInfo(next);
    onInfo?.(next);
  }, [server.url, server.token]);
  useEffect(() => { void load(); }, [load]);

  const open = (next: Step) => { setStep(next); setError(""); setCurrent(""); setPassword(""); setRepeat(""); setOthers(true); };
  const close = () => { if (!busy) setStep(undefined); };
  const run = async (work: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
      setStep(undefined);
      await load();
    } catch (e) { setError(message(e, fallback)); } finally { setBusy(false); }
  };
  const showCodes = (list: string[]) => { setCopied(false); setCodes(list); };

  const submit = () => {
    if (step === "create") {
      const weak = passwordHint(password, repeat);
      if (weak) return setError(weak);
      return void run(async () => showCodes((await createAccount(server, login, password)).recoveryCodes), "Could not create the account.");
    }
    if (step === "signin") return void run(async () => onSession((await signIn(server.url, info?.login ?? "", current)).token), "Could not sign in.");
    if (step === "password") {
      const weak = passwordHint(password, repeat);
      if (weak) return setError(weak);
      return void run(async () => { await changePassword(server, current, password, others); }, "Could not change the password.");
    }
    if (step === "codes") return void run(async () => showCodes((await newRecoveryCodes(server, current)).recoveryCodes), "Could not create recovery codes.");
    if (step === "token-off" || step === "token-on") return void run(async () => { await setTokenAccess(server, current, step === "token-on"); }, "Could not change the setting.");
  };

  if (!info || (!info.configured && !info.manage)) return null;
  const few = info.configured && info.recoveryCodes < 3;
  const dialog = step && step !== "signout" ? {
    create: { title: "Create your Based account", subtitle: "The account lives on your server. Nothing is sent anywhere else.", action: "Create account" },
    signin: { title: "Sign in on this device", subtitle: `Enter the password for ${info.login ?? "your account"}. This device gets its own key in place of the token.`, action: "Sign in" },
    password: { title: "Change password", subtitle: "", action: "Change password" },
    codes: { title: "New recovery codes", subtitle: "Your old codes stop working. Enter your password to continue.", action: "Create codes" },
    "token-off": { title: "Turn off the server token?", subtitle: "Devices and apps that still use the server token lose access until you sign them in. Agents on the server keep working. Enter your password to continue.", action: "Turn off" },
    "token-on": { title: "Allow the server token again?", subtitle: "Anyone with the server token can open this server from anywhere. Enter your password to continue.", action: "Allow" },
  }[step] : undefined;

  return <>
    {!info.configured ? (
      <Row label="Based account" hint="Sign in with email and password instead of the server token.">
        <BasedButton label="Create account…" onClick={() => { setLogin(""); open("create"); }} />
      </Row>
    ) : info.session ? (
      <Row label="Based account" hint={`${info.login} · signed in on this device${few ? ` · ${info.recoveryCodes} recovery ${info.recoveryCodes === 1 ? "code" : "codes"} left` : ""}`}>
        <BasedMenu label="Manage" align="end" items={[
          { label: "Change password…", onSelect: () => open("password") },
          { label: "New recovery codes…", description: `${info.recoveryCodes} left`, onSelect: () => open("codes") },
          {},
          { label: "Sign out", danger: true, onSelect: () => open("signout") },
        ]} />
      </Row>
    ) : (
      <Row label="Based account" hint={`${info.login} · this device still uses a token`}>
        <BasedButton label="Sign in…" onClick={() => open("signin")} />
      </Row>
    )}
    {info.configured && info.session ? (
      // Kein Schalter: der Schritt fragt das Passwort ab, ein Knopf sagt das ehrlicher.
      <Row label="Server token from other devices"
        hint={info.tokenRemote ? "Allowed: the server token still opens this server from anywhere. Turn it off once all your devices are signed in." : "Off: only signed-in and paired devices get in. Agents on the server keep working."}>
        <BasedButton label={info.tokenRemote ? "Turn off…" : "Allow…"} disabled={busy} onClick={() => open(info.tokenRemote ? "token-off" : "token-on")} />
      </Row>
    ) : null}

    {dialog ? (
      <BasedDialog open form busy={busy} onClose={close} onSubmit={submit} title={dialog.title} {...(dialog.subtitle ? { subtitle: dialog.subtitle } : {})} testID="account-dialog"
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
          <BasedButton label={dialog.action} variant={step === "token-off" ? "danger" : "primary"} busy={busy} onClick={submit} keys="Mod+Enter" />
        </>}>
        {step === "create" ? <BasedField label="Email" type="email" inputMode="email" autoComplete="username" autoFocus value={login} onChange={setLogin} disabled={busy} hint="Your sign-in name. Based sends no mail to it." /> : null}
        {step !== "create" ? <BasedField label={step === "password" ? "Current password" : "Password"} type="password" autoComplete="current-password" autoFocus value={current} onChange={setCurrent} disabled={busy} onEnter={step === "password" ? undefined : submit} /> : null}
        {step === "create" || step === "password" ? <>
          <BasedField label={step === "password" ? "New password" : "Password"} type="password" autoComplete="new-password" value={password} onChange={setPassword} disabled={busy} hint="At least 12 characters." />
          <BasedField label="Repeat password" type="password" autoComplete="new-password" value={repeat} onChange={setRepeat} disabled={busy} onEnter={submit} />
        </> : null}
        {step === "password" ? <BasedCheck label="Sign out my other devices" description="Devices that signed in with the old password. Paired devices stay." checked={others} onChange={setOthers} disabled={busy} /> : null}
        {error ? <p role="alert" className="dialog-error">{error}</p> : null}
      </BasedDialog>
    ) : null}

    {codes ? (
      <BasedDialog open form onClose={() => setCodes(undefined)} title="Save your recovery codes" testID="account-codes"
        subtitle="If you forget your password, one of these codes lets you set a new one. Each code works once. They are shown only now."
        actions={<>
          <BasedButton label={copied ? "Copied" : "Copy codes"} onClick={() => void copyText(codes.join("\n")).then(setCopied)} />
          <BasedButton label="I saved them" variant="primary" onClick={() => setCodes(undefined)} />
        </>}>
        <Snippet testID="account-codes-list">{codes.join("\n")}</Snippet>
      </BasedDialog>
    ) : null}

    <BasedConfirm open={step === "signout"} title="Sign out on this device?" actionLabel="Sign out" busy={busy}
      description="This device loses access to the server and stops syncing. Pages already stored here stay."
      onClose={close}
      onConfirm={() => void run(async () => { await signOut(server); onSignedOut(); }, "Could not sign out.")} />
  </>;
}
