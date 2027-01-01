// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { GOOGLE_API_FOR_HOST, googleSetupPrompt } from "../connections/setupPrompt.js";
import { SetupPrompt } from "../connections/SetupPromptButton.js";
import { BasedButton, BasedCheck, BasedField } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { aiEnabled } from "../shell/ai.js";
import { activeMcpRuntime } from "../chat/mcp.js";
import { secretVault } from "../shell/storage.js";
import { sharedAccounts } from "../connections/shared.js";
import { bindWorkspace, serverServices } from "../connections/googleServer.js";
import { googlePermissions, googleServices } from "../connections/googleWorkspace.js";
import { connectionSources } from "../connections/sources.js";
import { serverLabel } from "../connections/model.js";
import { googleClientProblem } from "../connections/oauth.js";
import { copyText } from "../shell/copyText.js";
import { gmailRequest, type GoogleMailServer } from "./gmail.js";
import { googleRedirect, googleServerSignIn } from "./googleSignIn.js";
import { mailStore, serverAccess } from "./store.js";

interface Props {
  accountID?: string | undefined;
  email?: string | undefined;
  target?: string | undefined;
  /** Aus „Google Calendar“ geöffnet: der Kalender ist vorgewählt (wo der Server ihn anbietet). */
  calendar?: boolean | undefined;
  onBack(): void;
  onDone(message?: string): void;
}

/** Was angeboten wird, die Prüfung und die Anmeldung: dasselbe im Browser und in der iPhone-App (mobile/NativeMailAccount.tsx). */
export function useGoogleMailForm({ accountID, email, target, calendar: wantCalendar = false, onDone }: Omit<Props, "onBack">) {
  const [server, setServer] = useState<GoogleMailServer>();
  const [configured, setConfigured] = useState(false);
  const [contacts, setContacts] = useState<boolean>();
  /** undefined: dieser Server bietet Google Calendar nicht an (älter, oder Kalender abgeschaltet). */
  const [calendar, setCalendar] = useState<boolean>();
  const [hadCalendar, setHadCalendar] = useState(false);
  const [workspace, setWorkspace] = useState<string[]>();
  const [showTools, setShowTools] = useState(false);
  const [hadTools, setHadTools] = useState(false);
  const [linked, setLinked] = useState(false);
  const [manual, setManual] = useState(false);
  const [clientID, setClientID] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const active = useRef<AbortController | undefined>(undefined);
  // Drive braucht einen Server, der auch die Dateiansicht bedient, und ein Gerät, das dort ablegen darf.
  const drive = sharedAccounts().getState().drive && sharedAccounts().canShare();
  const ask = manual;
  const needsSetup = !configured && !manual;
  const problem = ask ? googleClientProblem(clientID) : undefined;
  const redirect = server ? googleRedirect(server) : "";

  useEffect(() => {
    const check = new AbortController();
    void (async () => {
      const current = await serverAccess();
      if (!current || current.url !== target) throw new Error("Your Based server changed. Reopen the mail settings.");
      const url = new URL(current.url);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
        throw new Error("For Google sign-in, use HTTPS or the local Based server on this device.");
      const config = await gmailRequest<{ configured: boolean; contactsAvailable?: boolean; includeContacts?: boolean; calendarAvailable?: boolean; includeCalendar?: boolean; workspaceServices?: string[] }>(current, "config", { accountID }, check.signal);
      if (check.signal.aborted) return;
      setConfigured(config.configured);
      setLinked(config.includeContacts === true);
      setContacts(config.contactsAvailable ? config.includeContacts === true : undefined);
      setHadCalendar(config.includeCalendar === true);
      // Aus „Google Calendar“ geöffnet, aber dieser Server kann ihn nicht: das sagen, statt nur Gmail zu verbinden.
      if (wantCalendar && !config.calendarAvailable) throw new Error("This Based server cannot connect Google Calendar yet. Update it, or check that calendars are turned on, and try again.");
      setCalendar(config.calendarAvailable ? config.includeCalendar === true || wantCalendar : undefined);
      const services = config.workspaceServices;
      if (services?.length && (!aiEnabled() || !activeMcpRuntime()))
        throw Error("Enable AI and open Connections to review the linked Workspace tools.");
      if (services && aiEnabled() && activeMcpRuntime()) {
        setHadTools(services.length > 0);
        setWorkspace(services);
        setShowTools(services.length > 0);
      }
      setServer(current);
    })().catch(e => { if (!check.signal.aborted) setFailure(e instanceof Error ? e.message : "Could not reach your Based server."); });
    return () => { check.abort(); active.current?.abort(); };
  }, [accountID, target, wantCalendar]);

  const signIn = async () => {
    if (!server || needsSetup || busy || (showTools && !workspace?.length) || problem || (ask && (!clientID.trim() || !secret.trim()))) return;
    const stop = new AbortController();
    active.current = stop;
    setBusy(true);
    setFailure(undefined);
    try {
      const bindings = workspace?.map(service => ({ service, key: crypto.randomUUID() }));
      const account = await googleServerSignIn(server, {
        email, accountID, includeContacts: contacts, includeCalendar: calendar, workspace: bindings, ...(ask ? { clientID: clientID.trim(), clientSecret: secret.trim() } : {}),
      }, stop.signal);
      if (!account) return;
      const result = { account };
      setSecret("");
      void mailStore().refresh();
      if (contacts || linked) connectionSources.list().find(s => s.id === "contacts")?.refresh?.();
      if (calendar || hadCalendar) connectionSources.list().find(s => s.id === "caldav")?.refresh?.();
      let notice = "";
      if (bindings && (bindings.length || hadTools)) {
        try {
          const runtime = activeMcpRuntime();
          if (!runtime || !aiEnabled()) throw Error();
          const ready = await bindWorkspace(runtime, secretVault(), server.url, result.account.id, bindings, sharedAccounts());
          notice = bindings.length ? ` ${ready} of ${bindings.length} chat tools ready.` : " Chat tools disconnected.";
          if (ready < bindings.length) notice += " Check Google access in Connections.";
        } catch { notice = " Chat tools need setup. Reopen Gmail to review access."; }
      }
      if (!stop.signal.aborted) onDone("Connected " + result.account.email + (calendar ? " with Google Calendar." : ".") + notice + (contacts && !linked ? " Turn on contact sync in Connections → Google." : ""));
    } catch (e) {
      if (!stop.signal.aborted) setFailure(e instanceof Error ? e.message : "Google sign-in failed. Try again.");
    } finally {
      if (!stop.signal.aborted) setBusy(false);
    }
  };

  // Für den Einrichtungs-Prompt: die gewählten Workspace-Werkzeuge mit ihren Rechten und Diensten.
  const tools = googleServices.filter(g => workspace?.includes(g.id));
  const setup = () => googleSetupPrompt({
    app: "Based", redirect, agent: tools.length > 0,
    scopes: ["https://mail.google.com/", ...(contacts ? ["https://www.googleapis.com/auth/contacts"] : []), ...(calendar ? ["https://www.googleapis.com/auth/calendar"] : []), ...tools.flatMap(g => g.scopes ?? [])],
    mcpHosts: tools.map(g => new URL(g.url!).host),
    apis: ["Gmail API", ...(contacts ? ["People API"] : []), ...(calendar ? ["CalDAV API"] : []), ...tools.flatMap(g => GOOGLE_API_FOR_HOST[new URL(g.url!).host] ?? [])],
  });
  return {
    server, configured, contacts, setContacts, calendar, setCalendar, workspace, setWorkspace, showTools, manual, needsSetup,
    setManual: (open: boolean) => { setManual(open); setSecret(""); setClientID(""); setFailure(undefined); }, clientID, setClientID, secret, setSecret, busy, failure, drive, ask, problem, redirect, signIn, setup,
    chooseTools: (on: boolean) => { setShowTools(on); if (!on) setWorkspace([]); },
    stop: () => active.current?.abort(),
    ready: !!server && !needsSetup && !(showTools && !workspace?.length) && !problem && !(ask && (!clientID.trim() || !secret.trim())),
    words: {
      setup: "Google sign-in is not set up on this server. Ask your administrator to enable it, then reopen this form.",
      manual: manual ? "Close manual setup" : configured ? "Advanced setup" : "Set up Google manually",
      calendar: wantCalendar ? "Google Calendar uses the Google sign-in of Gmail on your Based server. One sign-in connects the mailbox and its calendars; a calendar without Gmail is not possible yet." : undefined,
      access: server && `Google requires full mail access${email ? " for " + email : ""} to sync and send mail. ${serverLabel(server.url)} stores your sign-in encrypted.`,
      gmailOnly: "This server supports Gmail sign-in only. Connect Contacts separately.",
      contacts: linked ? "Clear to stop contact sync when you sign in again." : "One sign-in. Enable two-way sync later in Connections.",
      withCalendar: hadCalendar ? "Clear to disconnect Google Calendar when you sign in again." : "Your Google calendars in Calendar and on Home, to read and change. Same sign-in.",
      withTools: hadTools ? "Signing in again replaces previous tool links for this mailbox." : drive ? "Use the same sign-in through this server." : "Use the same sign-in through this server. Drive connects separately.",
      tools: `Choose tools for ${sharedAccounts().canShare() ? "all your devices" : "this device"}. New tools start in chat only.`,
    },
    /** Die Werkzeuge, die dieser Server mit derselben Anmeldung bedient. */
    services: serverServices.filter(s => drive || s.id !== "google-drive").map(s => ({ id: s.id, label: s.name.replace(" (Google Workspace)", ""), detail: googlePermissions(s.scopes!) })),
  };
}

export function GoogleMailForm({ onBack, ...props }: Props) {
  const f = useGoogleMailForm(props);
  const { server, contacts, calendar, workspace, manual, clientID, secret, busy, failure, problem, redirect, signIn, words } = f;
  const [copied, setCopied] = useState(false);
  return <div className="mail-form" data-testid="mail-google-form">
    <div className="mail-form-fields">
      {server ? <>
        {words.calendar ? <p className="t-desc" data-testid="google-calendar-with-gmail">{words.calendar}</p> : null}
        <p className="t-desc">{words.access}</p>
        {contacts === undefined ? <p className="t-desc">{words.gmailOnly}</p>
          : <BasedCheck label="Include Google Contacts" checked={contacts} disabled={busy} onChange={f.setContacts} description={words.contacts} />}
        {calendar === undefined ? null : <BasedCheck label="Include Google Calendar" checked={calendar} disabled={busy} onChange={f.setCalendar} description={words.withCalendar} />}
        {workspace && <>
          <BasedCheck label="Include Workspace chat tools" disabled={busy} checked={f.showTools} description={words.withTools} onChange={f.chooseTools} />
          {f.showTools && <>
            <p className="t-desc">{words.tools}</p>
            <div className="conn-google-options" role="group" aria-label="Tools with Gmail">
              {f.services.map(s => <BasedCheck key={s.id} label={s.label}
                description={s.detail} checked={workspace.includes(s.id)} disabled={busy}
                onChange={on => f.setWorkspace(on ? [...workspace, s.id] : workspace.filter(id => id !== s.id))} />)}
            </div>
          </>}
        </>}
        {f.needsSetup ? <p className="t-desc" role="status">{words.setup}</p> : <div className="mail-form-toggle">
          <BasedButton variant="ghost" disabled={busy} label={words.manual} onClick={() => f.setManual(!manual)} />
        </div>}
        {f.ask ? <>
          <p className="t-desc mail-form-note">Create a web client in <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">Google Cloud</a>{contacts ? <> and enable <a href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noopener noreferrer">People API</a></> : null}{calendar ? <> {contacts ? "and" : "and enable"} <a href="https://console.cloud.google.com/apis/library/caldav.googleapis.com" target="_blank" rel="noopener noreferrer">CalDAV API</a></> : null}.</p>
          <SetupPrompt disabled={busy} text={f.setup()} />
          <div className="mail-form-redirect">
            <p className="t-desc" style={{ overflowWrap: "anywhere", userSelect: "text" }}>{redirect}</p>
            <BasedButton variant="secondary" label={copied ? "Copied" : "Copy redirect URI"} onClick={() => void copyText(redirect).then(setCopied)} />
          </div>
          <BasedField label="Web client ID" value={clientID} onChange={f.setClientID} autoComplete="off" required disabled={busy} {...(problem ? { error: problem } : {})} />
          <BasedField label="Client secret" type="password" value={secret} onChange={f.setSecret} required disabled={busy} autoComplete="off" onEnter={() => void signIn()} />
        </> : null}
      </> : !failure ? <p className="t-desc" role="status">Checking your Based server…</p> : null}
      {busy ? <p className="t-desc" role="status">Finish signing in with Google to verify the account.</p> : null}
      {failure ? <p className="mail-form-alert" role="alert">{failure}</p> : null}
    </div>
    <div className="mail-form-actions">
      <BasedButton variant="ghost" label={busy ? "Cancel sign-in" : "Back"} onClick={() => { f.stop(); onBack(); }} />
      {server && f.needsSetup ? <BasedButton variant="secondary" label={words.manual} onClick={() => f.setManual(true)} />
        : <BasedButton variant="primary" label="Sign in with Google" busy={busy} disabled={!f.ready} onClick={() => void signIn()} />}
    </div>
  </div>;
}
