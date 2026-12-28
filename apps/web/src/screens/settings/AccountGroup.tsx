// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Based-Konto in Settings → Sync & server (21.12.2026): Konto anlegen, dieses Gerät anmelden, Passwort ändern,
// Wiederherstellungs-Codes, Server-Token von außen abschalten, abmelden. Heikle Schritte fragen das Passwort ab.
import { BasedButton, BasedCheck, BasedConfirm, BasedDialog, BasedField, BasedMenu } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import { CodesLost, accountConfigured, accountInfo, changePassword, createAccount, newRecoveryCodes, passwordHint, setTokenAccess, signIn, signOut, type AccountInfo } from "../../shell/account.js";
import { takeSignInAgain } from "../../shell/syncProblem.js";
import { changeOwnPassword, signOutMember } from "../../shell/members.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { useCompanyLabel, useCompanySignIn } from "../../components/CompanySignIn.js";
import { useSecondFactor } from "../../components/SecondFactor.js";
import { startCompanySignIn } from "../../shell/companySignIn.js";
import { Row } from "./parts.js";
import { DeleteAccount } from "./DeleteAccount.js";
import { RecoveryCodes, SignOutFailed, sessionKey, useSignInSecurity } from "./SignInSecurity.js";
import { useTwoFactorSetup } from "./TwoFactorSetup.js";

type Step = "create" | "signin" | "again" | "password" | "codes" | "token-off" | "token-on" | "signout" | "still-in";

export interface AccountGroupProps {
  /** Zählt hoch, wenn der Firmen-Login oder die Pflicht zum zweiten Faktor geändert wurde. */
  companyRevision?: number;
  server: SyncConfig;
  /** Dieses Gerät mit dem neuen Geräte-Token weiter verbinden (nach „Sign in“). */
  onSession: (token: string) => Promise<void>;
  /** Verbindung dieses Geräts lösen (nach „Sign out“). */
  onSignedOut: () => void;
  /** Darf dieses Gerät Geräte und Zugänge verwalten? Für die Zeilen darunter. */
  onInfo?: (info: AccountInfo | undefined, server: SyncConfig) => void;
  /**
   * Der Server nimmt das Token dieses Geräts nicht mehr an (abgemeldet, widerrufen, Haupt-Token von außen aus). Dann
   * steht hier, was zu tun ist, statt eines Stands von vorher.
   */
  denied?: boolean;
}

export function AccountGroup({ server, onSession, onSignedOut, onInfo, denied = false, companyRevision = 0 }: AccountGroupProps) {
  const [info, setInfo] = useState<AccountInfo>();
  /** Hat der Server ein Konto? Ohne Zugang die einzige Auskunft, die er noch gibt. */
  const [hasAccount, setHasAccount] = useState<boolean>();
  const [step, setStep] = useState<Step>();
  const [codes, setCodes] = useState<string[]>();
  const second = useSecondFactor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [login, setLogin] = useState("");
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [others, setOthers] = useState(true);
  const [deleting, setDeleting] = useState(false);

  // Immer mit der aktuellen Verbindung fragen, und nur die jüngste Antwort gilt: nach „Sign in“ wechselt das Token,
  // eine ältere Anfrage darf den neuen Stand nicht überschreiben.
  const latest = useRef(server);
  latest.current = server;
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    const from = latest.current;
    const next = await accountInfo(from).catch(() => undefined);
    if (mine !== asked.current) return;
    setInfo(next);
    onInfo?.(next, from);
  }, [server.url, server.token]);
  // Auch neu fragen, wenn der Zugang wegfällt oder wiederkommt: sonst stünde „signed in on this device“ weiter da.
  useEffect(() => { void load(); }, [load, denied]);
  useEffect(() => {
    if (!denied) return;
    let live = true;
    void accountConfigured(server.url).then((has) => { if (live) setHasAccount(has === true); });
    return () => { live = false; };
  }, [denied, server.url]);

  const security = useSignInSecurity(server, { ownCodes: info?.admin !== true, onChanged: () => void load(), revision: companyRevision });
  // Neu anmelden geht auch über die Firma; wer dort nur diesen Weg hat, kennt kein Passwort.
  const company = useCompanyLabel(server.url, step === "again" || step === "signin");
  const browser = useCompanySignIn(async (device) => { if (device) await onSession(device.token); setStep(undefined); await load(); });

  // Dialog, Passwörter und eine Anmeldung im Browser gehören zu der Anmeldung, in der sie begonnen wurden (wie in
  // SignInSecurity.tsx). Ausgestellte Wiederherstellungs-Codes bleiben stehen, es gibt sie nur dieses eine Mal.
  const session = sessionKey(server);
  const [owner, setOwner] = useState(session);
  if (owner !== session) {
    setOwner(session);
    setStep(undefined);
    setDeleting(false);
    setLogin(""); setCurrent(""); setPassword(""); setRepeat("");
    setBusy(false);
    setError("");
    second.reset();
  }
  const stop = useRef(browser.cancel);
  stop.current = browser.cancel;
  useEffect(() => () => stop.current(), [session]);

  const open = (next: Step) => { setStep(next); setError(""); setCurrent(""); setPassword(""); setRepeat(""); setOthers(true); second.reset(); browser.cancel(); };
  // „Sign in again…“ im Hinweis der Hülle (shell/SyncDenied.tsx) öffnet den Dialog gleich mit.
  useEffect(() => {
    if (denied && hasAccount && takeSignInAgain()) { setLogin(""); open("again"); }
  }, [denied, hasAccount]);
  const close = () => { if (!busy && !browser.busy) { browser.cancel(); setStep(undefined); } };
  // Nach einem Wechsel der Anmeldung (auch dem eigenen) gehört der Dialog schon der neuen.
  const mine = () => sessionKey(latest.current) === session;
  const run = async (work: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
      if (mine()) setStep(undefined);
      await load();
    } catch (e) {
      if (!mine()) return;
      setError(second.explain(e, fallback));
      if (!(e instanceof CodesLost)) return;
      await load();
      if (mine()) { setCurrent(password); setStep("signin"); }
    } finally { if (mine()) setBusy(false); }
  };
  const leave = () => {
    if (busy) return;
    setBusy(true);
    setError("");
    void (info?.admin ? signOutMember : signOut)(server).then(() => { if (mine()) { setBusy(false); onSignedOut(); } }, (e: unknown) => {
      if (!mine()) return;
      setBusy(false);
      setError(e instanceof Error ? e.message : "Could not sign out.");
      setStep("still-in");
    });
  };
  const showCodes = (list: string[]) => setCodes(list);

  /** Neu anmelden; verlangt der Server dabei einen zweiten Faktor, übernimmt die Einrichtung und ruft es noch einmal auf. */
  const enter = (as: string, pass?: string) => void run(async () => {
    try { await onSession((await signIn(server.url, as, current, undefined, pass ?? second.value)).token); }
    catch (e) { if (setup.begin(server.url, e)) throw new Error(""); throw e; }
  }, "Could not sign in.");
  const signInAs = step === "again" ? login : info?.login ?? "";
  const setup = useTwoFactorSetup((pass) => enter(signInAs, pass));
  const submit = () => {
    if (step === "create") {
      const weak = passwordHint(password, repeat);
      if (weak) return setError(weak);
      return void run(async () => showCodes((await createAccount(server, login, password)).recoveryCodes), "Could not create the account.");
    }
    if (step === "signin" || step === "again") return enter(signInAs);
    if (step === "password") {
      const weak = passwordHint(password, repeat);
      if (weak) return setError(weak);
      return void run(async () => { await (info?.admin ? changeOwnPassword : changePassword)(server, current, password, others, second.value); }, "Could not change the password.");
    }
    if (step === "codes") return void run(async () => showCodes((await newRecoveryCodes(server, current, second.value)).recoveryCodes), "Could not create recovery codes.");
    if (step === "token-off" || step === "token-on") return void run(async () => { await setTokenAccess(server, current, step === "token-on", second.value); }, "Could not change the setting.");
  };

  const viaCompany = company && (step === "again" || step === "signin") && !browser.waiting
    ? <BasedButton label={`Sign in with ${company}`} type="button" disabled={busy || browser.busy} onClick={() => browser.start(server.url, () => startCompanySignIn(server.url))} /> : null;
  const problem = error || browser.error;
  // Diese Listen gibt es nur einmal: Sie bleiben bis „I saved them“ stehen, auch wenn der Kontostand danach nicht mehr kommt
  // (Astra, 27.12.2026, E14-007).
  const kept = <>
    {codes ? <RecoveryCodes codes={codes} twoFactor={security.two?.enabled === true} onClose={() => setCodes(undefined)} /> : null}
    {security.dialogs}
  </>;
  if (denied) {
    // Ohne Zugang gibt es keinen Kontostand mehr. Mit Konto: neu anmelden. Ohne: neu koppeln.
    return <>
      {kept}
      <Row label="Access" hint={hasAccount
        ? "This device was signed out or its key was revoked. Sign in again to keep syncing. Pages stored here stay."
        : hasAccount === false ? "The server no longer accepts this device. Disconnect, then connect again with a new pairing link or the server token. Pages stored here stay."
        : "The server no longer accepts this device. Pages stored here stay."}>
        {hasAccount ? <span data-testid="account-sign-in-again"><BasedButton label="Sign in again…" variant="primary" onClick={() => { setLogin(info?.login ?? ""); open("again"); }} /></span> : null}
      </Row>
      {setup.dialogs}
      {step === "again" && !setup.now ? (
        <BasedDialog open form busy={busy} onClose={close} onSubmit={submit} title="Sign in again" subtitle="This device gets a new key. Nothing stored here is lost." testID="account-dialog"
          actions={<>
            <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
            {browser.waiting ? null : <BasedButton label="Sign in" variant="primary" busy={busy || browser.busy} disabled={second.missing} onClick={submit} keys="Mod+Enter" />}
          </>}>
          {browser.waiting ? browser.panel() : <>
          <BasedField label="Email" type="email" inputMode="email" autoComplete="username" autoFocus={!login} value={login} onChange={setLogin} disabled={busy} />
          <BasedField label="Password" type="password" autoComplete="current-password" autoFocus={!!login} value={current} onChange={setCurrent} disabled={busy} onEnter={submit} />
          {second.field({ disabled: busy, onEnter: submit })}
          {viaCompany}
          </>}
          {problem ? <p role="alert" className="dialog-error">{problem}</p> : null}
        </BasedDialog>
      ) : null}
    </>;
  }
  if (!info || (!info.configured && !info.manage)) return <>{kept}</>;
  const few = info.configured && info.recoveryCodes < 3;
  const dialog = step && step !== "signout" && step !== "still-in" && step !== "again" ? {
    create: { title: "Create your Based account", subtitle: "The account lives on your server. Nothing is sent anywhere else.", action: "Create account" },
    signin: { title: "Sign in on this device", subtitle: `Enter the password for ${info.login ?? "your account"}. This device gets its own key in place of the token.`, action: "Sign in" },
    password: { title: "Change password", subtitle: "", action: "Change password" },
    codes: { title: "New recovery codes", subtitle: "Your old codes stop working. Enter your password to continue.", action: "Create codes" },
    "token-off": { title: "Turn off the server token?", subtitle: "Devices and apps that still use the server token lose access until you sign them in. Agents on the server keep working. Enter your password to continue.", action: "Turn off" },
    "token-on": { title: "Allow the server token again?", subtitle: "Anyone with the server token can open this server from anywhere. Enter your password to continue.", action: "Allow" },
  }[step] : undefined;

  return <>
    {kept}
    {!info.configured ? (
      <Row label="Based account" hint="Sign in with email and password instead of the server token.">
        <BasedButton label="Create account…" onClick={() => { setLogin(""); open("create"); }} />
      </Row>
    ) : info.session ? (
      <Row label="Based account" hint={`${info.login}${info.admin ? " · Admin" : ""} · signed in on this device${security.two?.enabled ? " · two-step sign-in on" : security.due ? ` · two-step sign-in: ${security.due.text.toLowerCase().replace(/ by (\w)/, (_, c: string) => " by " + c.toUpperCase())}` : ""}${few && !info.admin ? ` · ${info.recoveryCodes} recovery ${info.recoveryCodes === 1 ? "code" : "codes"} left` : ""}`}>
        <BasedMenu label="Manage" align="end" items={[
          ...(security.company?.only ? [] : [{ label: "Change password…", onSelect: () => open("password") }]),
          // Wiederherstellungs-Codes gehören zum Konto des Besitzers; ein Admin bekommt bei Bedarf einen Code vom Besitzer.
          ...(info.admin ? [] : [{ label: "New recovery codes…", description: `${info.recoveryCodes} left`, onSelect: () => open("codes") }]),
          ...security.items,
          {},
          { label: "Sign out", danger: true, onSelect: () => open("signout") },
          { label: "Delete account…", danger: true, onSelect: () => setDeleting(true) },
        ]} />
      </Row>
    ) : (
      <Row label="Based account" hint={`${info.login} · ${server.token.startsWith("bdo_") ? "this device is paired" : "this device still uses a token"}`}>
        <BasedButton label="Sign in…" onClick={() => open("signin")} />
      </Row>
    )}
    {info.configured && info.session && !info.admin ? (
      // Kein Schalter: der Schritt fragt das Passwort ab, ein Knopf sagt das ehrlicher.
      <Row label="Server token from other devices"
        hint={info.tokenRemote ? `Allowed: the server token still opens this server from anywhere${security.two?.enabled ? ", without your code" : ""}. Turn it off once all your devices are signed in.` : "Off: only signed-in and paired devices get in. Agents on the server keep working."}>
        <BasedButton label={info.tokenRemote ? "Turn off…" : "Allow…"} disabled={busy} onClick={() => open(info.tokenRemote ? "token-off" : "token-on")} />
      </Row>
    ) : null}

    {setup.dialogs}
    {dialog && !setup.now ? (
      <BasedDialog open form busy={busy} onClose={close} onSubmit={submit} title={dialog.title} {...(dialog.subtitle ? { subtitle: dialog.subtitle } : {})} testID="account-dialog"
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
          {browser.waiting ? null : <BasedButton label={dialog.action} variant={step === "token-off" ? "danger" : "primary"} busy={busy || browser.busy} disabled={second.missing} onClick={submit} keys="Mod+Enter" />}
        </>}>
        {browser.waiting ? browser.panel() : <>
        {step === "create" ? <BasedField label="Email" type="email" inputMode="email" autoComplete="username" autoFocus value={login} onChange={setLogin} disabled={busy} hint="Your sign-in name. Based sends no mail to it." /> : null}
        {step !== "create" ? <BasedField label={step === "password" ? "Current password" : "Password"} type="password" autoComplete="current-password" autoFocus value={current} onChange={setCurrent} disabled={busy} onEnter={step === "password" ? undefined : submit} /> : null}
        {step === "create" || step === "password" ? <>
          <BasedField label={step === "password" ? "New password" : "Password"} type="password" autoComplete="new-password" value={password} onChange={setPassword} disabled={busy} hint="At least 12 characters." />
          <BasedField label="Repeat password" type="password" autoComplete="new-password" value={repeat} onChange={setRepeat} disabled={busy} onEnter={submit} />
        </> : null}
        {step === "password" ? <BasedCheck label="Sign out my other devices" description="Ends every other sign-in, including paired devices and connected apps. Pair or connect them again afterwards." checked={others} onChange={setOthers} disabled={busy} /> : null}
        {second.field({ disabled: busy, onEnter: submit })}
        {viaCompany}
        </>}
        {problem ? <p role="alert" className="dialog-error">{problem}</p> : null}
      </BasedDialog>
    ) : null}

    {deleting && info.login ? <DeleteAccount server={server} login={info.login} role={info.admin ? "admin" : "owner"} companyOnly={security.company?.only === true} onClose={() => setDeleting(false)} onDeleted={onSignedOut} /> : null}

    <BasedConfirm open={step === "signout"} title="Sign out on this device?" actionLabel="Sign out" busy={busy}
      description="This device loses access to the server and stops syncing. Pages already stored here stay."
      onClose={close}
      onConfirm={leave} />
    {step === "still-in" ? <SignOutFailed error={error} onClose={close} onRetry={() => { setStep(undefined); leave(); }} /> : null}
  </>;
}
