// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState } from "react";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedField, BasedMenu, BasedPicker } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { CodingClient } from "@based/brain";
import { ChatGPTLogin } from "../chat/ChatGPTLogin.js";
import { ClaudeLogin, ownClaudeSignIn } from "../chat/ClaudeLogin.js";
import { resetText, type UsageWindow } from "../team/planUsage.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { useCodingConnection } from "./connection.js";

type Target = CodingClient["opts"];
export type Account = { id: string; name: string; provider: string; disconnected?: boolean; original?: boolean };
type Report = { state: "ready" | "signedOut" | "unavailable"; plan?: string; windows: UsageWindow[] };

export async function runtimeRequest<T>(target: Target, path: string, data?: unknown): Promise<T> {
  const response = await (target.fetch ?? fetch)(target.url.replace(/\/+$/, "") + "/coding/" + path, {
    method: data === undefined ? "GET" : "POST", cache: "no-store", credentials: "omit", redirect: "error",
    headers: { Authorization: "Bearer " + target.token, ...(data !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(data !== undefined && { body: JSON.stringify(data) }),
  });
  const result = await response.json().catch((e: unknown) => { if (response.ok) throw e; return {}; });
  if (!response.ok) throw Object.assign(new Error(result.error || "Check the connection and try again."), { status: response.status });
  return result;
}

interface AccountSettings { accounts: Account[]; /** Welche Konten es gibt, ist geklärt (auch: keine). Vorher startet nichts (Astra, E2-015). */ known: boolean; failed: boolean; retry: () => void; claudeSignIn?: string; projectFolder?: string; projectFolderLabel?: string }

export function useAccountSettings(target: Target | undefined, revision = 0) {
  const [{ of: _of, ...settings }, set] = useState<Omit<AccountSettings, "retry"> & { of?: string }>({ accounts: [], known: !target, failed: false });
  const { attempt, retry } = useRetry();
  useEffect(() => {
    let live = true;
    const of = target ? target.url + "\n" + target.token : "";
    // Nach einer Änderung bleibt die Liste stehen, bis die neue da ist.
    set((now) => now.of === of ? { ...now, failed: false } : { of, accounts: [], known: !target, failed: false });
    if (target) void runtimeRequest<AccountSettings>(target, "accounts").then(({ accounts, projectFolder, projectFolderLabel, claudeSignIn }) => {
      if (live) set({
        of, known: true, failed: false,
        accounts: Array.isArray(accounts) ? accounts : [],
        ...(typeof claudeSignIn === "string" && { claudeSignIn }),
        ...(typeof projectFolder === "string" && projectFolder.startsWith("/") && {
          projectFolder,
          ...(typeof projectFolderLabel === "string" && projectFolderLabel.startsWith("~/") &&
            projectFolder.endsWith(projectFolderLabel.slice(1)) && { projectFolderLabel }),
        }),
      });
    }).catch((e: { status?: number }) => {
      // Ein Server ohne getrennte Konten, oder sie gehören jemand anderem: dann gibt es keine zu wählen.
      if (live) set((now) => e.status === 404 || e.status === 403 ? { of, accounts: [], known: true, failed: false } : { ...now, failed: true });
    });
    return () => { live = false; };
  }, [target?.url, target?.token, revision, attempt]);
  return { ...settings, retry };
}

export function useAccounts(target: Target | undefined, revision = 0) {
  return useAccountSettings(target, revision).accounts;
}

function AccountRow({ target, row, change, local, ownLogin }: { target: Target; row: Account; local: boolean; /** Based bietet hier keine Anmeldung an. */ ownLogin: boolean; change: (action: string, id: string, name?: string) => void }) {
  const [report, setReport] = useState<Report>();
  const [rename, setRename] = useState<string>();
  const [login, setLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const check = () => {
    setBusy(true);
    void runtimeRequest<Report>(target, "accounts/" + row.id + "/check", {}).then(setReport)
      .catch(() => setReport({state:"unavailable",windows:[]})).finally(() => setBusy(false));
  };
  const Form = row.provider === "codex" ? ChatGPTLogin : ClaudeLogin;
  const state = row.disconnected ? "Disconnected" : report?.state === "signedOut" ? "Not signed in" : report && report.state !== "ready" ? "Could not reach the program" : "";
  return <li className="row">
    <StatusCircle state={row.disconnected ? "stopped" : report?.state === "ready" ? "done" : "open"} />
    <section className="grow team-text">
      <strong>{row.name} · {row.provider === "codex" ? "ChatGPT" : "Claude"}</strong>
      {(state || report?.plan) && <p className="t-desc" role="status">{[state, report?.plan].filter(Boolean).join(" · ")}</p>}
      {report?.windows.map(w => <p key={w.label} className="t-desc">{w.label} · {Math.round(100-w.usedPercent)}% left {resetText(w.resetsAt,Date.now())}</p>)}
      {report?.state === "ready" && !report.windows.length && <p className="t-desc">No limit reported.</p>}
      {ownLogin && !row.disconnected && report?.state === "signedOut" && <p className="t-desc">Sign in to Claude Code in a terminal on that computer, then check again.</p>}
      {rename !== undefined ? <section className="ai-actions">
        <BasedField label="Account name" value={rename} onChange={setRename} autoFocus />
        <BasedButton label="Cancel" variant="ghost" onClick={()=>setRename(undefined)} />
        <BasedButton label="Save name" onClick={()=>change("rename",row.id,rename)} />
      </section> : <section className="ai-actions">
        {!row.disconnected && <BasedButton label="Check plan" busy={busy} onClick={check} />}
        {!row.disconnected && !ownLogin && (login || report?.state !== "ready") && <BasedButton label={login ? "Back" : "Sign in"} variant="ghost" onClick={()=>setLogin(!login)} />}
        {row.disconnected && <BasedButton label="Reconnect" variant="ghost" onClick={()=>change("connect",row.id)} />}
        <BasedMenu label={"Actions for " + row.name} variant="ghost" icon={<Icon name="more" size={16} />} items={[
          ...(!row.disconnected && !ownLogin && !login && report?.state === "ready" ? [{ label: "Sign in again", onSelect: () => setLogin(true) }] : []),
          { label: "Rename", onSelect: () => setRename(row.name) },
          ...(row.disconnected ? [] : [{ label: "Disconnect", description: "Based stops using it. Its history stays on this computer.", onSelect: () => change("disconnect",row.id) }]),
        ]} />
      </section>}
      {login && <Form local={local} target={{ ...target, account:row.id }} onReady={()=>{ setLogin(false); check(); }} />}
    </section>
  </li>;
}

export function AccountList() {
  const { connection } = useCodingConnection();
  const [rev, setRev] = useState(0);
  const { accounts, claudeSignIn, failed, retry } = useAccountSettings(connection,rev);
  const ownLogin = (provider: string) => provider === "claude" && ownClaudeSignIn(claudeSignIn);
  // Ein weiteres Claude-Konto ließe sich nur über Based anmelden.
  const programs = accounts.filter(a => a.original && !ownLogin(a.provider));
  const [provider, setProvider] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  if (connection && failed && !accounts.length) return <LoadProblem what="your accounts" retry={retry} />;
  if (!connection || !accounts.length) return null;
  const change = (action: string, id: string, name?: string) => {
    if (saving) return;
    setError("");
    setSaving(true);
    void runtimeRequest(connection,"accounts",{ action,id,name }).then(()=>{
      setRev(rev+1); setProvider(""); setName("");
    }).catch(e=>setError(e.message)).finally(()=>setSaving(false));
  };
  return <section aria-label="Subscription accounts">
    <header className="ai-actions"><h2 className="grow">Your accounts</h2>
      {!provider && programs[0] && <BasedButton label="Add account" onClick={()=>setProvider(programs[0]!.provider)} />}</header>
    {error && <p role="alert">{error}</p>}
    {failed && <LoadProblem what="the latest accounts" retry={retry} />}
    {provider && <section className="ai-actions">
      <BasedPicker label="Program" value={provider} onChange={setProvider} options={programs.map(a=>({id:a.provider,label:a.provider === "codex" ? "ChatGPT" : "Claude"}))} />
      <BasedField label="Account name" placeholder="Work" value={name} onChange={setName} autoFocus />
      <BasedButton label="Cancel" variant="ghost" onClick={()=>setProvider("")} />
      <BasedButton label="Save account" busy={saving} disabled={!name.trim()} onClick={()=>change("add",provider,name)} />
    </section>}
    <ul className="group lines runtime-list">{accounts.map(row=><AccountRow key={row.id} target={connection} row={row} local={connection.source==="local"} ownLogin={ownLogin(row.provider)} change={change} />)}</ul>
  </section>;
}
