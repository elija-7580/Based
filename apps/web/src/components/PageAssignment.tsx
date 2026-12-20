// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID, type AgentSnapshot, type Assignee, type DelegateResult } from "@based/brain";
import { BasedButton, BasedField, BasedPicker } from "@based/ui/astryx";
import { useRef, useState } from "react";
import { aiSetting } from "../shell/ai.js";
import { isGuest } from "../shell/guest.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import "./pageAssignment.css";

type Props = {
  client: StoreClient;
  pageID: string;
  title: string;
  kind: string;
  snap: AgentSnapshot | undefined;
  onNavigate(route: Route): void;
  close(): void;
};

const main = "agent:" + MAIN_AGENT_ID;
type Target = { id: string; label: string; to: Assignee };

export function PageAssignment({ client, pageID, title, kind, snap, onNavigate, close }: Props) {
  const [draft, setDraft] = useState("");
  const [recipient, setRecipient] = useState(main);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ rowID: string; runID: string; duplicate: boolean }>();
  const pending = useRef(false);
  const options: Target[] = [
    { id: main, label: "Main agent", to: { agentID: MAIN_AGENT_ID } },
    ...(snap?.agents ?? []).filter(a => a.id !== MAIN_AGENT_ID).map(a => ({ id: "agent:" + a.id, label: a.name, to: { agentID: a.id } })),
    ...(snap?.squads ?? []).map(s => ({ id: "squad:" + s.id, label: s.name + " · Squad", to: { squadID: s.id } })),
  ];
  const send = async () => {
    if (pending.current || saved || !draft.trim() || !aiSetting.get() || isGuest() || client.getState().status.state === "readonly") return;
    const target = options.find(o => o.id === recipient);
    if (!target) return setError("Choose an available agent or squad.");
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await client.agents<DelegateResult>({
        op: "delegate", to: target.to, text: draft.trim(), source: { type: "page", id: pageID },
      });
      if (result.status === "rejected") return setError(result.message);
      setSaved({ rowID: result.rowID, runID: result.run.id, duplicate: result.status === "duplicate" });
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
      if (e.defaultPrevented || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); if (!pending.current) close(); }
      if (e.key === "Enter") { e.stopPropagation(); e.preventDefault(); if (!e.repeat) void send(); }
    }}>
    {saved ? <>
      <span className="t-desc" role="status">{saved.duplicate ? "Already assigned" : "Saved in Tasks"} · {draft}</span>
      <BasedButton label="Open task" onClick={() => onNavigate({ name: "page", id: saved.rowID })} />
      <BasedButton label="Open run" onClick={() => onNavigate({ name: "agent", id: saved.runID })} />
      <BasedButton label="Done" variant="ghost" onClick={close} />
    </> : <>
      <div className="page-assignment-text">
        <BasedField autoFocus label="Instructions" labelHidden value={draft} disabled={busy}
          placeholder={"What should the agent do with this " + kind + "?"}
          onChange={v => { setDraft(v); setError(""); }} />
      </div>
      <BasedPicker label="To" options={options} value={recipient} defaultValue={main} testID="source-recipient"
        onChange={v => { if (!pending.current) { setRecipient(v); setError(""); } }} />
      <BasedButton label="Assign" variant="primary" disabled={!draft.trim()} busy={busy} onClick={() => void send()} />
      <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
      <span className="page-assignment-context t-desc">Linked to {title || "Untitled"} · Saved in Tasks on assignment</span>
      {error && <span role="alert" className="t-desc">{error}</span>}
    </>}
  </section>;
}
