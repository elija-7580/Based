// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { parsePairingLink } from "../shell/pairing.js";
import { deviceNode, syncConfig } from "../shell/storage.js";
import { assertEmptyDevice, inspectWorkspace, joinTarget } from "../shell/join.js";
import { accountConfigured, passwordHint, recoverAccount, signIn } from "../shell/account.js";
import { joinWithCode } from "../shell/members.js";
import { rememberGuest } from "../shell/guest.js";
import { secretVault } from "../shell/storage.js";
import { LogoIntro } from "../components/LogoIntro.js";
import { Figure } from "./Desk.js";
import { PairingCode, ScanPairing, useInvitation, usePairing } from "./Pairing.js";
import "./welcome.css";

export function WorkspaceStart({ begin }: { begin: () => void }) {
  const [join, setJoin] = useState(false);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pairing = usePairing();
  const ticket = token.startsWith("bdp_");
  // Based-Konto (21.12.2026): hat der Server eines, ist die Anmeldung mit E-Mail und Passwort der erste Weg; das
  // Geräte-Token bleibt daneben. Wer selbst gewählt hat, wird nicht mehr umgestellt.
  const [mode, setMode] = useState<"token" | "account" | "recover" | "invite">("token");
  const [chosen, setChosen] = useState(false);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const choose = (next: typeof mode) => { setMode(next); setChosen(true); setError(""); setPassword(""); };
  // Wer schon ein Token tippt, hat gewählt (wie unter Settings → Sync & server).
  const typedToken = token.trim() !== "";
  useEffect(() => {
    if (!join || ticket || chosen || busy || typedToken || !/^https?:\/\/[^/\s]+\.[^/\s]+/.test(url.trim())) return;
    let live = true;
    const timer = setTimeout(() => void accountConfigured(url).then((has) => { if (live && has) setMode("account"); }), 400);
    return () => { live = false; clearTimeout(timer); };
  }, [join, ticket, chosen, busy, typedToken, url]);
  const byAccount = !ticket && mode !== "token";
  // „invite“ (24.12.2026): Einmal-Code eines Mitglieds (Einladung oder Zurücksetzen); die Adresse steckt im Code.
  const ready = byAccount ? !!password && (mode === "invite" ? !!code.trim() : !!login.trim() && (mode === "account" || !!code.trim())) : !!token.trim();
  useInvitation((incoming) => {
    if (busy) return;
    setJoin(true);
    setError("error" in incoming ? incoming.error : "");
    setUrl("config" in incoming ? incoming.config.url : "");
    setToken("config" in incoming ? incoming.config.token : "");
  });
  const changeAddress = (input: string) => {
    const pair = parsePairingLink(input);
    const badLink = !pair && /^(based:\/\/|#pair\?)|#pair\?/i.test(input.trim());
    setUrl(pair?.url ?? (badLink ? "" : input));
    setToken(pair?.token ?? "");
    setError(badLink ? "Invalid or insecure link. Create a new link on the other device." : "");
  };
  const connect = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await assertEmptyDevice();
      if (!globalThis.indexedDB) throw new Error("Device storage is unavailable.");
      let target = { url, token };
      if (byAccount) {
        const weak = mode === "recover" || mode === "invite" ? passwordHint(password) : undefined;
        if (weak) throw new Error(weak);
        // Adresse wie bei jedem anderen Weg prüfen (HTTPS oder Tailnet), bevor das Passwort irgendwohin geht.
        const server = joinTarget({ url, token: "account" }).url;
        target = mode === "invite" ? await joinWithCode(server, code, password) : mode === "recover" ? await recoverAccount(server, login, code, password) : await signIn(server, login, password);
        // Wie bei der Kopplung: das ausgestellte Geräte-Token bleibt hier, falls das Speichern scheitert.
        // Mitglied (24.12.2026): es sieht nur Freigegebenes und öffnet deshalb wie ein eingeladener Gast – eigener
        // Speicher, kein Arbeitsbereich des Besitzers auf diesem Gerät. Das Token liegt verschlüsselt im Gerät.
        if (target.token.startsWith("bdu_")) {
          setPassword("");
          setCode("");
          const id = await rememberGuest(secretVault(), { server: target.url, secret: target.token });
          location.replace(`${location.pathname}?guest=${id}`);
          return;
        }
        setUrl(target.url);
        setToken(target.token);
        setPassword("");
        setCode("");
        setMode("token");
        setChosen(true);
      } else if (ticket) {
        target = await pairing.redeem(target);
        // Keep the issued token in this screen if the network drops or storage fails. A retry must not redeem twice.
        setToken(target.token);
      }
      target = await inspectWorkspace(target);
      await assertEmptyDevice();
      if (deviceNode.get() || await syncConfig.load()) {
        setError("Another tab started Based. Reload before connecting.");
        return;
      }
      await syncConfig.save(target).catch(() => { throw new Error("Could not save the device. Check available storage and try Connect again."); });
      begin();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
    } finally { setBusy(false); }
  };
  return <main className="content welcome workspace-start" data-testid="workspace-start" data-tone="sun" data-theme="light">
    <div className="column">
      <header className="welcome-head">
        <LogoIntro />
        <h1 className="t-title">{join ? "Open your workspace" : "Where do you want to start?"}</h1>
        <p className="t-desc welcome-lead">{join
          ? ticket ? "Check the server address. Connect only if you created this invitation on your other device."
            : mode === "account" ? "Sign in with the account on your Based server."
            : mode === "recover" ? "Use one of the recovery codes you saved when you created the account. Each code works once."
            : mode === "invite" ? "Enter the code you got from the person who manages this workspace, and choose your password. The code works once."
            : "Open Sync & server on your other device and choose Pair a device. Paste the link here or enter your server and device token."
          : "Start with an empty workspace stored on this device, or pair with your existing Based server to sync across devices."}</p>
      </header>
      {join ? <form className="welcome-tour" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <BasedField label="Server address or pairing link" autoFocus={!ticket} autoComplete="off" disabled={busy} value={url} onChange={changeAddress} />
        {ticket ? null : byAccount ? <>
          {mode === "invite" ? <BasedField label="Invite or reset code" autoComplete="off" disabled={busy} value={code} onChange={setCode} placeholder="bdi_…" />
            : <BasedField label="Email" type="email" inputMode="email" autoComplete="username" disabled={busy} value={login} onChange={setLogin} />}
          {mode === "recover" ? <BasedField label="Recovery code" autoComplete="off" disabled={busy} value={code} onChange={setCode} placeholder="xxxx-xxxx-xxxx" /> : null}
          <BasedField label={mode === "account" ? "Password" : "New password"} type="password" autoComplete={mode === "account" ? "current-password" : "new-password"} disabled={busy} value={password} onChange={setPassword}
            {...(mode === "account" ? {} : { hint: "At least 12 characters." })} />
          <div className="tour-actions">
            {mode === "account" ? <>
              <BasedButton label="Forgot password?" type="button" variant="ghost" disabled={busy} onClick={() => choose("recover")} />
              <BasedButton label="Have a code?" type="button" variant="ghost" disabled={busy} onClick={() => { setCode(""); choose("invite"); }} />
            </> : <BasedButton label="Back to sign in" type="button" variant="ghost" disabled={busy} onClick={() => { setCode(""); choose("account"); }} />}
            <BasedButton label="Use a device token" type="button" variant="ghost" disabled={busy} onClick={() => choose("token")} />
          </div>
        </> : <>
          <ScanPairing disabled={busy} onLink={changeAddress} />
          <BasedField label="Device token" type="password" autoComplete="off" disabled={busy} value={token} onChange={setToken} />
          <div className="tour-actions">
            <BasedButton label="Sign in with email" type="button" variant="ghost" disabled={busy} onClick={() => choose("account")} />
          </div>
        </>}
        {pairing.code ? <PairingCode {...pairing} /> : null}
        {error ? <p role="alert" className="t-desc dialog-error">{error}</p> : null}
        {!pairing.code ? <footer className="tour-actions">
          <BasedButton label="Back" type="button" variant="ghost" disabled={busy} onClick={() => { setJoin(false); changeAddress(""); setMode("token"); setChosen(false); setPassword(""); setCode(""); }} />
          <BasedButton label={!byAccount ? "Connect" : mode === "recover" ? "Reset password" : mode === "invite" ? "Set password and sign in" : "Sign in"} type="submit" variant="primary" busy={busy} disabled={!url.trim() || !ready} />
        </footer> : null}
      </form> : <div className="welcome-choices">
        <BasedButton label="Start on this device" variant="primary" onClick={begin} />
        <BasedButton label="Open an existing workspace" onClick={() => setJoin(true)} />
      </div>}
      <p className="t-desc">{join ? byAccount ? "Signing in gives this device its own key. You can sign it out later in Sync & server on any signed-in device." : "A device token gives this device access to the workspace. You can revoke it later from the main device." : "You can connect mail, calendars and models later in Connections."}</p>
    </div>
    <Figure name={join ? "plug" : "run"} />
  </main>;
}
