// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { isInvitation, linkLike, parsePairingLink, typingLink } from "../shell/pairing.js";
import { deviceNode, syncConfig } from "../shell/storage.js";
import { askableAddress, assertEmptyDevice, inspectWorkspace, joinTarget, PairingUnreachable } from "../shell/join.js";
import { accountConfigured, passwordHint, recoverAccount, signIn } from "../shell/account.js";
import { isMemberSession, joinWithCode, openAsMember } from "../shell/members.js";
import { startCompanySignIn } from "../shell/companySignIn.js";
import { useCompanyLabel, useCompanySignIn } from "../components/CompanySignIn.js";
import { useSecondFactor } from "../components/SecondFactor.js";
import type { SyncConfig } from "../worker/protocol.js";
import { copyText } from "../shell/copyText.js";
import { readableSecret } from "../shell/twoFactor.js";
import { useTwoFactorSetup } from "./settings/TwoFactorSetup.js";
import { LogoIntro } from "../components/LogoIntro.js";
import { Figure } from "./Desk.js";
import { useNativeStart, type NativeStartField, type NativeStartStep } from "../mobile/nativeStart.js";
import { PAIRING_CODE_TEXT, PairingCode, readPairingLink, ScanPairing, useInvitation, usePairing } from "./Pairing.js";
import "./welcome.css";

/** Die erste Frage. Sie liegt in der iPhone-App auch unter „Open your workspace“, wenn der Finger zurückzieht. */
const QUESTION = {
  title: "Where do you want to start?", lead: "Start with an empty workspace stored on this device, or connect to the workspace on your other devices.",
  foot: "You can connect mail, calendars and models later in Connections.",
};
const OPEN_TITLE = "Open your workspace", CODE_LABEL = "Code or device token";

export function WorkspaceStart({ begin }: { begin: () => void }) {
  const [join, setJoin] = useState(false);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [{ error, tries }, setProblem] = useState({ error: "", tries: 0 });
  const setError = (text: string) => setProblem((p) => ({ error: text, tries: p.tries + (text ? 1 : 0) }));
  const pairing = usePairing();
  const ticket = token.startsWith("bdp_");
  // Von Hand ins Feld geschrieben: Es bleibt stehen, auch wenn der Code wie ein Kopplungs-Ticket („bdp_…“) beginnt.
  const [byHand, setByHand] = useState(false);
  const fromLink = ticket && !byHand;
  // Based-Konto (21.12.2026): hat der Server eines, ist die Anmeldung mit E-Mail und Passwort der erste Weg; das
  // Geräte-Token bleibt daneben. Wer selbst gewählt hat, wird nicht mehr umgestellt.
  const [mode, setMode] = useState<"token" | "account" | "recover" | "invite">("token");
  const [chosen, setChosen] = useState(false);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const second = useSecondFactor();
  // Verlangt der Server einen zweiten Faktor, den das Konto noch nicht hat, richtet die Person ihn hier gleich ein.
  const setup = useTwoFactorSetup((pass) => void connect(pass));
  // Firmen-Login (24.12.2026): gibt es ihn am Server, steht er neben E-Mail und Passwort.
  const company = useCompanySignIn((device) => { if (device) return enter(device); });
  const choose = (next: typeof mode) => {
    // Ein getipptes „bdp_…“ bestimmte sonst weiter, was hier steht, und „Sign in with email“ täte nichts (Astra, S8-009).
    if (next !== "token" && ticket) { setToken(""); setByHand(false); }
    setMode(next); setChosen(true); setError(""); setPassword(""); setCode(""); second.reset(); company.cancel();
  };
  // Wer schon ein Token tippt, hat gewählt (wie unter Settings → Sync & server).
  const typedToken = token.trim() !== "";
  useEffect(() => {
    if (!join || ticket || chosen || busy || typedToken || !askableAddress(url)) return;
    let live = true;
    const timer = setTimeout(() => void accountConfigured(url).then((has) => { if (live && has) setMode("account"); }), 400);
    return () => { live = false; clearTimeout(timer); };
  }, [join, ticket, chosen, busy, typedToken, url]);
  // Ein getippter Link steht noch als Text da: Erst wenn er gelesen ist, steht die Adresse fest, und so lange fragt hier
  // nichts nach Zugangsdaten (sie gingen beim Lesen wieder verloren).
  const typed = linkLike(url);
  const byAccount = !ticket && !typed && mode !== "token";
  // „invite“ (24.12.2026): Einmal-Code eines Mitglieds (Einladung oder Zurücksetzen); die Adresse steckt im Code.
  const companyName = useCompanyLabel(url, join && byAccount && (mode === "account" || mode === "invite"));
  const ready = byAccount ? !second.missing && !!password && (mode === "invite" ? !!code.trim() : !!login.trim() && (mode === "account" || !!code.trim())) : !!token.trim();
  /** Eine andere Adresse ist ein anderer Server: was für den vorigen eingegeben wurde, geht nie an den neuen, und eine
   *  Firmen-Anmeldung, die dort noch läuft, öffnet hier nichts mehr. */
  const forget = () => { setPassword(""); setCode(""); second.reset(); setup.cancel(); company.cancel(); };
  useInvitation((incoming) => {
    forget();
    setJoin(true);
    setError("error" in incoming ? incoming.error : "");
    setUrl("config" in incoming ? incoming.config.url : "");
    setToken("config" in incoming ? incoming.config.token : "");
    setByHand(false);
  }, busy);
  const typeToken = (value: string) => { setByHand(true); setToken(value); };
  const typeAddress = (input: string) => {
    if (!typingLink(url, input)) return changeAddress(input);
    forget(); setUrl(input); setToken(""); setError("");
  };
  const changeAddress = (input: string) => {
    const pair = parsePairingLink(input);
    const badLink = !pair && linkLike(input);
    forget();
    setUrl(pair?.url ?? (badLink ? "" : input));
    setToken(pair?.token ?? "");
    setByHand(false);
    // Ein älterer Link bringt ein Gerätetoken mit: Es gilt statt der Anmeldung, die hier vielleicht gerade steht.
    if (pair && !isInvitation(pair.token)) { setMode("token"); setChosen(true); }
    setError(badLink ? "Invalid or insecure link. Create a new link on the other device." : "");
  };
  /** Angemeldetes Gerät in diesen Arbeitsbereich bringen. Mitglieder öffnen nur Freigegebenes (shell/members.ts). */
  const enter = async (device: SyncConfig, signedIn = true) => {
    if (signedIn) { setPassword(""); setCode(""); }
    if (signedIn && isMemberSession(device)) return openAsMember(device);
    // Wie bei der Kopplung: das ausgestellte Geräte-Token bleibt hier, falls das Speichern scheitert.
    if (signedIn) { setUrl(device.url); setToken(device.token); setMode("token"); setChosen(true); }
    const target = await inspectWorkspace(device);
    await assertEmptyDevice();
    if (deviceNode.get() || await syncConfig.load()) {
      setError("Another tab started Based. Reload before connecting.");
      return;
    }
    await syncConfig.save(target).catch(() => { throw new Error("Could not save the device. Check available storage and try Connect again."); });
    begin();
  };
  // Adresse wie bei jedem anderen Weg prüfen (HTTPS oder Tailnet), bevor Passwort oder Code irgendwohin gehen.
  const serverAddress = () => joinTarget({ url, token: "account" }).url;
  const prepare = async () => {
    await assertEmptyDevice();
    if (!globalThis.indexedDB) throw new Error("Device storage is unavailable.");
  };
  const connect = async (pass?: string) => {
    if (busy) return;
    // Den getippten Link jetzt lesen, die Adresse zeigen und noch einmal bestätigen lassen.
    if (typed) return changeAddress(url);
    setBusy(true);
    setError("");
    try {
      await prepare();
      if (byAccount) {
        const weak = mode === "recover" || mode === "invite" ? passwordHint(password) : undefined;
        if (weak) throw new Error(weak);
        const server = serverAddress();
        const proof = pass ?? second.value;
        await enter(mode === "invite" ? await joinWithCode(server, code, password, undefined, proof) : mode === "recover" ? await recoverAccount(server, login, code, password, undefined, proof) : await signIn(server, login, password, undefined, proof));
      } else {
        let target = { url, token };
        if (isInvitation(token)) {
          target = await pairing.redeem(target).catch((e: unknown) => {
            // The code is spent or wrong: make room for a new one instead of a Connect button that cannot work.
            if (!(e instanceof PairingUnreachable)) { setToken(""); setChosen(true); }
            throw e;
          });
          // Keep the issued token in this screen if the network drops or storage fails. A retry must not redeem twice.
          setToken(target.token);
          setMode("token");
          setChosen(true);
        }
        await enter(target, false);
      }
    } catch (e) {
      if (byAccount && setup.begin(url, e)) return;
      setError(second.explain(e, "Could not connect."));
    } finally { setBusy(false); }
  };
  const withCompany = () => {
    setError("");
    let server: string;
    try { server = serverAddress(); } catch (e) { return setError(e instanceof Error ? e.message : "Check the server address."); }
    company.start(server, async () => { await prepare(); return startCompanySignIn(server, mode === "invite" ? code : undefined); });
  };
  const waiting = busy || company.busy;
  const leave = () => { if (company.waiting) return company.cancel(); setJoin(false); changeAddress(""); setMode("token"); setChosen(false); };
  // Der kurze Code zum Abtippen steht offen da, ein Token nicht.
  const secretToken = token.startsWith("bd") || token.length > 9;
  const scannable = !ticket && !company.waiting && mode !== "invite" && mode !== "recover";
  const lead = !join ? QUESTION.lead
    : ticket ? "Check the server address. Connect only if you created this invitation on your other device."
    : mode === "account" ? "Sign in with the account on your Based server. If your other device shows a short code, choose Use a code."
    : mode === "recover" ? "Use one of the recovery codes you saved when you created the account. Each code works once. All other devices and connected apps are signed out, and your company sign-in is disconnected."
    : mode === "invite" ? "Enter the code you got from the person who manages this workspace, and choose your password. The code works once."
    : "On a device that already has your workspace, open Settings, Sync & server, and choose Add device. Scan the code it shows, or type its address and short code here.";
  const foot = !join ? QUESTION.foot
    : byAccount ? "Signing in gives this device its own key. You can sign it out later in Sync & server on any signed-in device."
    : "This device gets its own key. You can revoke it later under Devices on your other device.";
  const submitLabel = !byAccount ? "Connect" : mode === "recover" ? "Reset password" : mode === "invite" ? "Set password and sign in" : "Sign in";
  const companyLabel = companyName ? (mode === "invite" ? `Join with ${companyName} instead` : `Sign in with ${companyName}`) : "";
  const problem = error || company.error;

  // Dieselben Felder und Wege für die iPhone-App (mobile/nativeStart.ts).
  const off = waiting ? { disabled: true as const } : {};
  const fields: (NativeStartField & { set: (value: string) => void })[] = !join ? [] : [
    { id: "url", label: "Server address or pairing link", value: url, keys: "url", ...off, set: typeAddress },
    ...(fromLink || typed ? [] : company.waiting ? (company.code?.field ? [{ id: "company", label: company.code.field.label, value: company.code.field.value, placeholder: company.code.field.placeholder, keys: "code" as const, focus: true as const, ...(company.busy ? off : {}), set: company.code.field.set }] : [])
      : byAccount ? [
        ...(mode === "invite" ? [] : [{ id: "email", label: "Email", value: login, keys: "email" as const, fill: "username" as const, ...off, set: setLogin }]),
        ...(mode === "account" ? [] : [{ id: "code-" + mode, label: mode === "invite" ? "Invite or reset code" : "Recovery code", value: code, placeholder: mode === "invite" ? "bdi_…" : "xxxx-xxxx-xxxx", keys: "code" as const, ...off, set: setCode }]),
        { id: "password-" + mode, label: mode === "account" ? "Password" : "New password", value: password, keys: "secret" as const, fill: mode === "account" ? "password" as const : "new-password" as const, ...(mode === "account" ? {} : { hint: "At least 12 characters." }), ...off, set: setPassword },
        ...(second.needed ? [{ id: "second", label: "Code from your authenticator app", value: second.code, keys: "code" as const, fill: "one-time-code" as const, hint: "Six digits. A recovery code works too.", focus: true as const, ...off, set: second.setCode }] : []),
      ] : [{ id: "token", label: CODE_LABEL, value: token, placeholder: "XXXX-XXXX", keys: secretToken ? "secret" as const : "code" as const, ...off, set: typeToken }]),
  ];
  const tool = (id: string, label: string, run: () => void, disabled = waiting) => ({ id, label, run, ...(disabled ? { disabled: true as const } : {}) });
  const tools = !join || ticket || typed || company.waiting || pairing.code ? [] : byAccount ? [
    ...(companyLabel ? [tool("company", companyLabel, () => withCompany(), waiting || (mode === "invite" && !code.trim()))] : []),
    ...(mode === "account" ? [tool("recover", "Forgot password?", () => choose("recover")), tool("invite", "Have a code?", () => { setCode(""); choose("invite"); })]
      : [tool("account", "Back to sign in", () => { setCode(""); choose("account"); })]),
    tool("token", "Use a code", () => choose("token")),
  ] : [tool("account", "Sign in with email", () => choose("account"))];
  const question: NativeStartStep = {
    id: "question", tone: "sun", figure: "run", logo: true, whole: true, ...QUESTION,
    buttons: [{ id: "begin", label: "Start on this device", primary: true }, { id: "join", label: "Open an existing workspace" }],
  };
  const canSend = company.waiting ? !!company.code?.field?.value.trim() && !company.busy : !waiting && !!url.trim() && (typed || ready);
  const opened: NativeStartStep = {
    id: "join", tone: "sun", figure: "plug", title: OPEN_TITLE, lead, ...(waiting || company.waiting ? {} : { back: "question" }), foot,
    fields: fields.map(({ set: _, ...field }) => field), tools: tools.map(({ run: _, ...t }) => t), ...(scannable && !waiting ? { link: true as const } : {}),
    ...(company.code ? { status: company.code.text } : {}), ...(pairing.code ? { code: { value: pairing.code, text: PAIRING_CODE_TEXT } } : {}), ...(problem ? { error: problem, tries } : {}), ...(waiting ? { busy: true as const } : {}),
    buttons: pairing.code ? [{ id: "cancel", label: "Cancel pairing" }] : [
      ...(company.waiting && !company.code?.field ? [] : [{ id: "send", label: company.waiting ? "Continue" : submitLabel, primary: true as const, ...(canSend || waiting ? {} : { disabled: true as const }) }]),
      ...(company.waiting ? [{ id: "leave", label: "Cancel", quiet: true as const }] : []),
    ],
  };
  // Der zweite Faktor als eigener Schritt: erst der Schlüssel und der erste Code, dann einmal die Codes zum Aufheben.
  const now = setup.now, copyBack = now?.codes ? now.codes.join("\n") : now?.secret ?? "";
  const securing: NativeStartStep | undefined = now && {
    id: "secure", tone: "sun", figure: "plug", title: now.codes ? "Save your recovery codes" : "Set up two-step sign-in",
    lead: now.codes ? "If you lose your phone, enter one of these codes instead of the one from the app. Each code works once. They are shown only now."
      : "This workspace requires two-step sign-in. Add this key to your authenticator app, for example Apple Passwords, then enter the six digits it shows.",
    status: now.codes ? copyBack : readableSecret(now.secret),
    fields: now.codes ? [] : [{ id: "setup", label: "Code", value: now.code, placeholder: "123456", keys: "code", fill: "one-time-code", focus: true, ...(now.busy ? { disabled: true as const } : {}) }],
    tools: [{ id: "copy", label: now.codes ? "Copy codes" : "Copy key" }], ...(now.error ? { error: now.error, tries: 1 } : {}), ...(now.busy ? { busy: true as const } : {}),
    buttons: now.codes ? [{ id: "saved", label: "I saved them", primary: true }] : [{ id: "secure", label: "Turn on and sign in", primary: true, ...(now.code.trim() || now.busy ? {} : { disabled: true as const }) }, { id: "unsecure", label: "Cancel", quiet: true }],
  };
  const read = (text: string) => { const link = readPairingLink(text); if (link) changeAddress(link); return !!link; };
  const send = () => { if (company.waiting) company.code?.send(); else if (canSend) void connect(); };
  const native = useNativeStart(securing ? { at: "secure", steps: [securing] } : join ? { at: "join", steps: [question, opened] } : { at: "question", steps: [question] }, {
    go: (to: string) => { if (to === "question" && !waiting) leave(); },
    set: (id: string, value: string) => { if (id === "setup") return now?.setCode(value); fields.find((f) => f.id === id)?.set(value); },
    submit: () => { if (now) now.submit(); else send(); },
    // `null`: iOS hat gefragt und durfte die Zwischenablage nicht hergeben.
    link: (text: string | null) => { if (text === null) setError("Paste the link into the address field."); else if (!read(text)) setError("Copy a single-use pairing link from your other device first."); },
    scan: (text: string) => read(text),
    press: (id: string) => {
      const run = { begin, join: () => setJoin(true), send, cancel: pairing.cancel, leave, secure: () => now?.submit(), saved: () => now?.finish(), unsecure: setup.cancel, copy: () => void copyText(copyBack) }[id];
      if (run) run(); else tools.find((t) => t.id === id && !t.disabled)?.run();
    },
  });
  return <main className="content welcome workspace-start" data-testid="workspace-start" data-tone="sun" data-theme="light">
    <div className="column">
      <header className="welcome-head">
        <LogoIntro />
        <h1 className="t-title">{join ? OPEN_TITLE : QUESTION.title}</h1>
        <p className="t-desc welcome-lead">{lead}</p>
      </header>
      {join ? <form className="welcome-tour" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        {scannable ? <ScanPairing disabled={waiting} form={[url, token, login, password, code].join("\n")} onLink={changeAddress} /> : null}
        <BasedField label="Server address or pairing link" autoFocus={!ticket && !native && !globalThis.matchMedia?.("(pointer: coarse)").matches} autoComplete="off" disabled={waiting} value={url} onChange={typeAddress} />
        {fromLink || typed ? null : company.waiting ? company.panel() : byAccount ? <>
          {mode === "invite" ? <BasedField label="Invite or reset code" autoComplete="off" disabled={waiting} value={code} onChange={setCode} placeholder="bdi_…" />
            : <BasedField label="Email" type="email" inputMode="email" autoComplete="username" disabled={waiting} value={login} onChange={setLogin} />}
          {mode === "recover" ? <BasedField label="Recovery code" autoComplete="off" disabled={waiting} value={code} onChange={setCode} placeholder="xxxx-xxxx-xxxx" /> : null}
          <BasedField label={mode === "account" ? "Password" : "New password"} type="password" autoComplete={mode === "account" ? "current-password" : "new-password"} disabled={waiting} value={password} onChange={setPassword}
            {...(mode === "account" ? {} : { hint: "At least 12 characters." })} />
          {second.field({ disabled: waiting })}
          {companyName ? <div className="tour-actions"><BasedButton label={companyLabel} type="button" disabled={waiting || (mode === "invite" && !code.trim())} onClick={withCompany} /></div> : null}
          <div className="tour-actions">
            {mode === "account" ? <>
              <BasedButton label="Forgot password?" type="button" variant="ghost" disabled={waiting} onClick={() => choose("recover")} />
              <BasedButton label="Have a code?" type="button" variant="ghost" disabled={waiting} onClick={() => { setCode(""); choose("invite"); }} />
            </> : <BasedButton label="Back to sign in" type="button" variant="ghost" disabled={waiting} onClick={() => { setCode(""); choose("account"); }} />}
            <BasedButton label="Use a code" type="button" variant="ghost" disabled={waiting} onClick={() => choose("token")} />
          </div>
        </> : <>
          <BasedField label={CODE_LABEL} placeholder="XXXX-XXXX" type={secretToken ? "password" : "text"} autoComplete="off" disabled={waiting} value={token} onChange={typeToken} />
          <div className="tour-actions">
            <BasedButton label="Sign in with email" type="button" variant="ghost" disabled={waiting} onClick={() => choose("account")} />
          </div>
        </>}
        {pairing.code ? <PairingCode {...pairing} /> : null}
        {problem ? <p role="alert" className="t-desc dialog-error">{problem}</p> : null}
        {!pairing.code ? <footer className="tour-actions">
          <BasedButton label="Back" type="button" variant="ghost" disabled={waiting} onClick={leave} />
          {company.waiting ? null : <BasedButton label={submitLabel} type="submit" variant="primary" busy={busy} disabled={waiting || !url.trim() || !(typed || ready)} />}
        </footer> : null}
      </form> : <div className="welcome-choices">
        <BasedButton label="Start on this device" variant="primary" onClick={begin} />
        <BasedButton label="Open an existing workspace" onClick={() => setJoin(true)} />
      </div>}
      <p className="t-desc">{foot}</p>
    </div>
    <Figure name={join ? "plug" : "run"} />
    {native ? null : setup.dialogs}
  </main>;
}
