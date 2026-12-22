// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { googleSetupPrompt } from "../connections/setupPrompt.js";
import { SetupPrompt } from "../connections/SetupPrompt.js";
import type { MailAccount } from "@based/brain/mail";
import { BasedButton, BasedCheck, BasedField } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { aiEnabled } from "../shell/ai.js";
import { activeMcpRuntime } from "../chat/mcp.js";
import { secretVault } from "../shell/storage.js";
import { bindWorkspace, serverServices } from "../connections/googleServer.js";
import { googlePermissions } from "../connections/googleWorkspace.js";
import { connectionSources } from "../connections/sources.js";
import { serverLabel } from "../connections/model.js";
import { googleClientProblem, waitAtServer } from "../connections/oauth.js";
import { isTauri } from "../desktop.js";
import { copyText } from "../shell/copyText.js";
import { gmailRequest, type GoogleMailServer } from "./gmail.js";
import { mailStore, serverAccess } from "./store.js";

interface Props {
  accountID?: string | undefined;
  email?: string | undefined;
  target?: string | undefined;
  onBack(): void;
  onDone(message?: string): void;
}

export function GoogleMailForm({ accountID, email, target, onBack, onDone }: Props) {
  const [server, setServer] = useState<GoogleMailServer>();
  const [configured, setConfigured] = useState(false);
  const [contacts, setContacts] = useState<boolean>();
  const [workspace, setWorkspace] = useState<string[]>();
  const [showTools, setShowTools] = useState(false);
  const [hadTools, setHadTools] = useState(false);
  const [linked, setLinked] = useState(false);
  const [manual, setManual] = useState(false);
  const [copied, setCopied] = useState(false);
  const [clientID, setClientID] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const active = useRef<AbortController | undefined>(undefined);
  const ask = manual || !configured;
  const problem = ask ? googleClientProblem(clientID) : undefined;
  const redirect = server ? server.url.replace(/\/+$/, "") + "/oauth/callback" : "";

  useEffect(() => {
    const check = new AbortController();
    void (async () => {
      const current = await serverAccess();
      if (!current || current.url !== target) throw new Error("Your Based server changed. Reopen the mail settings.");
      const url = new URL(current.url);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
        throw new Error("For Google sign-in, use HTTPS or the local Based server on this device.");
      const config = await gmailRequest<{ configured: boolean; contactsAvailable?: boolean; includeContacts?: boolean; workspaceServices?: string[] }>(current, "config", { accountID }, check.signal);
      if (check.signal.aborted) return;
      setConfigured(config.configured);
      setLinked(config.includeContacts === true);
      setContacts(config.contactsAvailable ? config.includeContacts === true : undefined);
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
  }, [accountID, target]);

  const signIn = async () => {
    if (!server || busy || (showTools && !workspace?.length) || problem || (ask && (!clientID.trim() || !secret.trim()))) return;
    const stop = new AbortController();
    active.current = stop;
    setBusy(true);
    setFailure(undefined);
    let popup: Window | null = null;
    const close = () => { try { popup?.close(); } catch { /* Already closed. */ } };
    stop.signal.addEventListener("abort", close, { once: true });
    try {
      if (!isTauri()) {
        popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
        if (!popup) throw new Error("Allow the Google sign-in window and try again.");
        popup.opener = null;
      }
      const bindings = workspace?.map(service => ({ service, key: crypto.randomUUID() }));
      const grant = await gmailRequest<{ url: string; state: string }>(server, "start", {
        redirect, email, accountID, includeContacts: contacts, workspace: bindings, ...(ask ? { clientID: clientID.trim(), clientSecret: secret.trim() } : {}),
      }, stop.signal);
      if (stop.signal.aborted) return;
      if (new URL(grant.url).origin !== "https://accounts.google.com") throw new Error("Invalid Google sign-in address.");
      if (popup) popup.location.replace(grant.url);
      else await (await import("@tauri-apps/plugin-opener")).openUrl(grant.url);
      const code = await waitAtServer(server, grant.state, stop.signal);
      if (stop.signal.aborted) return;
      const result = await gmailRequest<{ account: MailAccount }>(server, "finish", { state: grant.state, code }, stop.signal);
      if (stop.signal.aborted) return;
      setSecret("");
      void mailStore().refresh();
      if (contacts || linked) connectionSources.list().find(s => s.id === "contacts")?.refresh?.();
      let notice = "";
      if (bindings && (bindings.length || hadTools)) {
        try {
          const runtime = activeMcpRuntime();
          if (!runtime || !aiEnabled()) throw Error();
          const ready = await bindWorkspace(runtime, secretVault(), server.url, result.account.id, bindings);
          notice = bindings.length ? ` ${ready} of ${bindings.length} chat tools ready.` : " Chat tools disconnected.";
          if (ready < bindings.length) notice += " Check Google access in Connections.";
        } catch { notice = " Chat tools need setup. Reopen Gmail to review access."; }
      }
      if (!stop.signal.aborted) onDone("Connected " + result.account.email + "." + notice + (contacts && !linked ? " Turn on contact sync in Connections → Google." : ""));
    } catch (e) {
      if (!stop.signal.aborted) setFailure(e instanceof Error ? e.message : "Google sign-in failed. Try again.");
    } finally {
      close();
      if (!stop.signal.aborted) setBusy(false);
    }
  };

  return <div className="mail-form" data-testid="mail-google-form">
    <div className="mail-form-fields">
      {server ? <>
        <p className="t-desc">Google requires full mail access{email ? " for " + email : ""} to sync and send mail. {serverLabel(server.url)} stores your sign-in encrypted.</p>
        {contacts === undefined ? <p className="t-desc">This server supports Gmail sign-in only. Connect Contacts separately.</p> : <>
          <BasedCheck label="Include Google Contacts" checked={contacts} disabled={busy} onChange={setContacts}
            description={linked ? "Clear to stop contact sync when you sign in again."
              : "One sign-in. Enable two-way sync later in Connections."} />
        </>}
        {workspace && <>
          <BasedCheck label="Include Workspace chat tools" disabled={busy} checked={showTools}
            description={hadTools ? "Signing in again replaces previous tool links for this mailbox." : "Use the same sign-in through this server. Drive connects separately."}
            onChange={on => { setShowTools(on); if (!on) setWorkspace([]); }} />
          {showTools && <>
            <p className="t-desc">Choose tools for this device. New tools start in chat only. Enable the selected APIs and AI agent access in Google Cloud.</p>
            <div className="conn-google-options" role="group" aria-label="Tools with Gmail">
              {serverServices.map(s => <BasedCheck key={s.id} label={s.name.replace(" (Google Workspace)", "")}
                description={googlePermissions(s.scopes!)} checked={workspace.includes(s.id)} disabled={busy}
                onChange={on => setWorkspace(on ? [...workspace, s.id] : workspace.filter(id => id !== s.id))} />)}
            </div>
          </>}
        </>}
        {configured ? <div className="mail-form-toggle">
          <BasedButton variant="ghost" disabled={busy} label={manual ? "Use configured client" : "Use a different Google client"} onClick={() => setManual(!manual)} />
        </div> : null}
        {ask ? <>
          <p className="t-desc mail-form-note">Create a web client in <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">Google Cloud</a>{contacts ? <> and enable <a href="https://console.cloud.google.com/apis/library/people.googleapis.com" target="_blank" rel="noopener noreferrer">People API</a></> : null}.</p>
          <SetupPrompt disabled={busy} text={googleSetupPrompt({
            app: "Based", redirect, scopes: ["https://mail.google.com/", ...(contacts ? ["https://www.googleapis.com/auth/contacts"] : [])],
            apis: ["Gmail API", ...(contacts ? ["People API"] : [])],
          })} />
          <div className="mail-form-redirect">
            <p className="t-desc" style={{ overflowWrap: "anywhere", userSelect: "text" }}>{redirect}</p>
            <BasedButton variant="secondary" label={copied ? "Copied" : "Copy redirect URI"} onClick={() => void copyText(redirect).then(setCopied)} />
          </div>
          <BasedField label="Web client ID" value={clientID} onChange={setClientID} autoComplete="off" required disabled={busy} {...(problem ? { error: problem } : {})} />
          <BasedField label="Client secret" type="password" value={secret} onChange={setSecret} required disabled={busy} autoComplete="off" onEnter={() => void signIn()} />
        </> : null}
      </> : !failure ? <p className="t-desc" role="status">Checking your Based server…</p> : null}
      {busy ? <p className="t-desc" role="status">Finish signing in with Google to verify the account.</p> : null}
      {failure ? <p className="mail-form-alert" role="alert">{failure}</p> : null}
    </div>
    <div className="mail-form-actions">
      <BasedButton variant="ghost" label={busy ? "Cancel sign-in" : "Back"} onClick={() => { active.current?.abort(); onBack(); }} />
      <BasedButton variant="primary" label="Sign in with Google" busy={busy} disabled={!server || (showTools && !workspace?.length) || !!problem || (ask && (!clientID.trim() || !secret.trim()))} onClick={() => void signIn()} />
    </div>
  </div>;
}
