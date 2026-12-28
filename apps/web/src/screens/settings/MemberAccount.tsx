// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Das eigene Konto eines Mitglieds (24.12.2026). Mitglieder sehen nur Freigegebenes und haben keine Einstellungen;
// dieses Menü steht deshalb unten in ihrer Leiste und auf der Seite „Nothing is shared with you yet“.
import { BasedButton, BasedCheck, BasedConfirm, BasedDialog, BasedField, BasedMenu } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { copyWithNote } from "../../components/CopyNote.js";
import { useSecondFactor } from "../../components/SecondFactor.js";
import { passwordHint } from "../../shell/account.js";
import { changeOwnPassword, isMemberSession, memberSelf, signOutMember } from "../../shell/members.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { DeleteAccount } from "./DeleteAccount.js";
import { sessionKey, SignOutFailed, useSignInSecurity } from "./SignInSecurity.js";

/** Was der Server noch nicht hat und mit dem Abmelden weg wäre: sein Text (leer: anderes als Text). `undefined`: nichts. */
export type Unsent = () => Promise<string | undefined> | undefined;

/** Zeigt nichts, solange nicht feststeht, dass hier ein Konto angemeldet ist (Gäste über einen Link haben keines). */
export function MemberAccount({ server, onSignedOut, unsent }: { server: SyncConfig; onSignedOut: () => void; unsent?: Unsent }) {
  const session = sessionKey(server);
  const latest = useRef(session);
  latest.current = session;
  // Eigener Teilbaum je Sitzung: Name, offener Dialog und Passwörter gehören zu genau einem Server.
  return <Account key={session} server={server} unsent={unsent} onSignedOut={() => { if (latest.current === session) onSignedOut(); }} />;
}

function Account({ server, unsent, onSignedOut }: { server: SyncConfig; unsent: Unsent | undefined; onSignedOut: () => void }) {
  const [me, setMe] = useState<{ login?: string | undefined }>();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    void memberSelf(server).then((found) => { if (live) setMe({ login: found?.login }); });
    return () => { live = false; };
  }, [server.url, server.token, tries]);
  if (me?.login) return <Menu server={server} login={me.login} unsent={unsent} onSignedOut={onSignedOut} />;
  // Ein Mitglied, dessen Name gerade nicht zu erfahren ist (Server nicht erreichbar): abmelden geht trotzdem.
  return me && isMemberSession(server) ? <Menu server={server} unsent={unsent} onSignedOut={onSignedOut} onReload={() => setTries((n) => n + 1)} /> : null;
}

function Menu({ server, login, unsent, onSignedOut, onReload }: { server: SyncConfig; login?: string; unsent: Unsent | undefined; onSignedOut: () => void; onReload?: () => void }) {
  const security = useSignInSecurity(server);
  const second = useSecondFactor();
  const [step, setStep] = useState<"password" | "signout" | "unsent" | "still-in">();
  const [left, setLeft] = useState("");
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [others, setOthers] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = (next: typeof step) => { setStep(next); setCurrent(""); setPassword(""); setRepeat(""); setOthers(true); setError(""); second.reset(); };
  const close = () => { if (!busy) setStep(undefined); };
  const save = async () => {
    if (busy) return;
    const weak = passwordHint(password, repeat);
    if (weak) return setError(weak);
    setBusy(true);
    setError("");
    try { await changeOwnPassword(server, current, password, others, second.value); setStep(undefined); } catch (e) { setError(second.explain(e, "Could not change the password.")); } finally { setBusy(false); }
  };
  const askSignOut = async () => {
    const waiting = unsent?.();
    if (!waiting) return open("signout");
    const text = await waiting;
    setLeft(text ?? "");
    open(text === undefined ? "signout" : "unsent");
  };
  const signOut = () => {
    setBusy(true);
    setError("");
    void signOutMember(server).then(onSignedOut, (e: unknown) => {
      setBusy(false);
      setError(e instanceof Error ? e.message : "Could not sign out.");
      setStep("still-in");
    });
  };
  return <span data-testid="member-account">
    {/* Pflicht mit Frist: danach endet die Anmeldung, also steht es da, ohne dass man das Menü öffnet. */}
    {security.due ? <BasedButton label={"Two-step sign-in" + (security.due.day ? ` by ${security.due.day}` : "")} ariaLabel={`Set up two-step sign-in. ${security.due.text}.`} onClick={security.due.start} /> : null}
    <BasedMenu label={login ?? "Your account"} variant="ghost" align="start" items={[
      ...(onReload ? [{ label: "Reload account", description: "Could not be loaded", onSelect: onReload }] : [
        ...(security.company?.only ? [] : [{ label: "Change password…", onSelect: () => open("password") }]),
        ...security.items,
      ]),
      {},
      { label: "Sign out", danger: true, onSelect: () => void askSignOut() },
      // Ohne geladenes Konto fehlt die Adresse, mit der die Person bestätigt.
      ...(login ? [{ label: "Delete account…", danger: true, onSelect: () => setDeleting(true) }] : []),
    ]} />
    {security.dialogs}
    {deleting && login ? <DeleteAccount server={server} login={login} role="member" companyOnly={security.company?.only === true} onClose={() => setDeleting(false)} onDeleted={onSignedOut} /> : null}
    {step === "password" ? (
      <BasedDialog open form busy={busy} onClose={close} onSubmit={() => void save()} title="Change password" testID="account-dialog"
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
          <BasedButton label="Change password" variant="primary" busy={busy} onClick={() => void save()} keys="Mod+Enter" />
        </>}>
        <BasedField label="Current password" type="password" autoComplete="current-password" autoFocus value={current} onChange={setCurrent} disabled={busy} />
        <BasedField label="New password" type="password" autoComplete="new-password" value={password} onChange={setPassword} disabled={busy} hint="At least 12 characters." />
        <BasedField label="Repeat password" type="password" autoComplete="new-password" value={repeat} onChange={setRepeat} disabled={busy} onEnter={() => void save()} />
        {second.field({ disabled: busy, onEnter: () => void save() })}
        <BasedCheck label="Sign out my other devices" checked={others} onChange={setOthers} disabled={busy} />
        {error ? <p role="alert" className="dialog-error">{error}</p> : null}
      </BasedDialog>
    ) : null}
    <BasedConfirm open={step === "signout"} title="Sign out on this device?" actionLabel="Sign out" busy={busy}
      description="You can sign in again any time." onClose={close}
      onConfirm={signOut} />
    {step === "unsent" ? (
      <BasedDialog open busy={busy} onClose={close} title={left ? "Some of your text isn’t on the server yet" : "Some of your changes aren’t on the server yet"} testID="sign-out-unsent"
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
          {left ? <BasedButton label="Copy text" variant="secondary" disabled={busy} onClick={() => void copyWithNote(left, "Text copied.")} /> : null}
          <BasedButton label="Sign out" variant="danger" busy={busy} onClick={signOut} />
        </>}>
        <p>{left ? "Signing out removes it from this device. Copy it to keep it." : "Signing out removes them from this device."}</p>
      </BasedDialog>
    ) : null}
    {step === "still-in" ? <SignOutFailed error={error} onClose={close} onRetry={() => { setStep(undefined); signOut(); }} /> : null}
  </span>;
}
