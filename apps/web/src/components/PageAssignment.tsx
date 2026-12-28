// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useKeptDraft } from "../shell/useKeptDraft.js";
import type { AgentSnapshot, DelegateResult } from "@based/brain";
import { BasedButton, BasedField, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { useRef, useState, useSyncExternalStore } from "react";
import type { MailStore } from "../mail/store.js";
import { aiSetting } from "../shell/ai.js";
import { isGuest } from "../shell/guest.js";
import type { Route } from "../shell/router.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { assignmentOptions } from "../team/assignment.js";
import { statusLabel } from "../team/model.js";
import type { StoreClient } from "../worker/client.js";
import "./pageAssignment.css";

type Props = {
  client: StoreClient;
  snap: AgentSnapshot | undefined;
  close(): void;
};
export type AssignmentSource = { type: "person" | "page" | "task"; id: string }
  | { type: "mail"; id: string; accountID: string; store: MailStore };

export function PageAssignment({ pageID, title, kind, onNavigate, ...props }: Props & {
  pageID: string; title: string; kind: string; onNavigate(route: Route): void;
}) {
  return <SourceAssignment {...props} source={{ type: "page", id: pageID }}
    placeholder={"What should the agent do with this " + kind + "?"}
    context={"Linked to " + (title || "Untitled") + " · Saved in Tasks on assignment"}
    onOpen={(type, id) => onNavigate({ name: type === "run" ? "agent" : "page", id })} />;
}

export function SourceAssignment({ client, source, snap, placeholder, context, onOpen, close: closed }: Props & {
  source: AssignmentSource; placeholder: string; context: string; onOpen(type: "task" | "run", id: string): void;
}) {
  const [draft, setDraft] = useKeptDraft(JSON.stringify(["assign", source.type, source.type === "mail" ? source.accountID : "", source.id]));
  const close = () => { setDraft(""); closed(); };
  const [recipient, setRecipient] = useState("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ rowID: string; runID: string; duplicate: boolean; who: string }>();
  const pending = useRef(false);
  const loadError = useSnapshot(client, "agents", !snap);
  const readOnly = useSyncExternalStore(client.subscribe, () => client.getState().status.state === "readonly");
  const taskTitle = source.type === "task" ? client.getState().titles.get(source.id) : undefined;
  const { options, target } = assignmentOptions(snap, recipient, [taskTitle, draft].join(" "));
  const hasTask = !!draft.trim() || !!taskTitle?.trim();
  const run = saved && snap?.runs.find(r => r.id === saved.runID);
  const send = async () => {
    if (pending.current || saved || !snap || !hasTask || !aiSetting.get() || isGuest() || client.getState().status.state === "readonly") return;
    if (!target) return setError("Choose an available agent or squad.");
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const input = { to: target.to, text: draft.trim() };
      if (source.type === "mail") {
        const result = await source.store.assignThread(source.accountID, source.id, input);
        setSaved({ rowID: result.rowID, runID: result.runID, duplicate: false, who: target.label });
        setDraft("");
      } else {
        const result = await client.agents<DelegateResult>({
          op: "delegate", ...input, ...(source.type === "task" ? { rowID: source.id } : { source: { type: source.type, id: source.id } }),
        });
        if (result.status === "rejected") return setError(result.message);
        if (result.status === "duplicate" && draft.trim()) return setError("Already assigned. These instructions weren’t sent. Choose another recipient or open the run in Activity.");
        setSaved({ rowID: result.rowID, runID: result.run.id, duplicate: result.status === "duplicate", who: target.label });
        setDraft("");
      }
      window.dispatchEvent(new Event("based:relations-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save this task. Check your workspace.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <section className="page-assignment" data-testid="source-assignment" aria-label="Assign a task"
    onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing) return;
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); if (!pending.current) close(); }
      if (e.key === "Enter" && !e.shiftKey && !e.altKey && (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { e.stopPropagation(); e.preventDefault(); if (!e.repeat) void send(); }
    }}>
    {saved ? <>
      <span className="t-desc" role="status">{saved.duplicate ? "Already assigned" : "Saved in Tasks"} · {saved.who}
        {run ? " · " + statusLabel(run.data.status) : ""}
        {run?.data.status === "failed" && " · Open the run to see what failed and retry."}</span>
      {source.type !== "task" && <BasedButton label="Open task" onClick={() => onOpen("task", saved.rowID)} />}
      <BasedButton label="Open run" onClick={() => onOpen("run", saved.runID)} />
      <BasedButton label="Done" variant="ghost" onClick={close} />
    </> : <>
      <div className="page-assignment-text">
        {source.type === "page"
          ? <BasedField autoFocus label="Instructions" labelHidden value={draft} disabled={busy}
              placeholder={placeholder} onChange={v => { setDraft(v); setError(""); }} />
          : <BasedTextArea autoFocus label="Instructions" rows={2} value={draft} disabled={busy}
              placeholder={taskTitle ? "Optional details for this task" : placeholder}
              onChange={v => { setDraft(v); setError(""); }} />}
      </div>
      {snap && <BasedPicker label="To" options={options} value={recipient} defaultValue="auto" testID="source-recipient"
        onChange={v => { if (!pending.current) { setRecipient(v); setError(""); } }} />}
      <BasedButton label="Assign" variant="primary" disabled={!snap || !target || !hasTask || readOnly} busy={busy} onClick={() => void send()} />
      <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
      <span className="page-assignment-context t-desc" data-page={source.type === "page" ? "" : undefined} title={context}>{context}</span>
      {loadError ?? (!snap && <span className="t-desc" role="status">Loading agents…</span>)}
      {readOnly && <span role="status" className="t-desc">This workspace is read-only right now. Your text stays here.</span>}
      {!target && !error && <span role="alert" className="t-desc">Choose an available agent or squad.</span>}
      {error && <span role="alert" className="t-desc">{error}</span>}
    </>}
  </section>;
}
