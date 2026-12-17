// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID } from "@based/brain";
import { BasedButton, BasedDialog, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { useRef, useState, useSyncExternalStore } from "react";
import type { MailStore } from "../mail/store.js";
import { aiSetting } from "../shell/ai.js";
import { isGuest } from "../shell/guest.js";
import { pushOpenLinks } from "../shell/openLinks.js";
import { linkOf } from "../shell/objects.js";
import type { StoreClient } from "../worker/client.js";

type Source = { type: "person" | "page"; id: string } | { type: "task"; id: string }
  | { type: "mail"; id: string; accountID: string; store: MailStore };
type Props = { client: StoreClient; source: Source };

export function AssignSource({ client, source }: Props) {
  const enabled = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const [open, setOpen] = useState(false);
  if (!enabled || !state.ready || state.status.state === "readonly" || isGuest()) return null;
  return <>
    <BasedButton label="Assign to agent…" variant="ghost" onClick={() => setOpen(true)} />
    {open && <Assignment key={source.id} client={client} source={source} close={() => setOpen(false)} />}
  </>;
}

function Assignment({ client, source, close }: Props & { close: () => void }) {
  const [text, setText] = useState("");
  const [agentID, setAgentID] = useState<string>(MAIN_AGENT_ID);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string>();
  const [run, setRun] = useState<string>();
  const snap = client.getState().agents;
  const options = [{ id: MAIN_AGENT_ID, label: "Main agent" }, ...(snap?.agents ?? [])
    .filter(a => a.id !== MAIN_AGENT_ID).map(a => ({ id: a.id, label: a.name }))];
  async function assign() {
    if (pending.current || run || !text.trim() || isGuest() || client.getState().status.state === "readonly") return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const input = { to: { agentID }, text: text.trim() };
      if (source.type === "mail") {
        const result = await source.store.assignThread(source.accountID, source.id, input);
        setRun(result.runID);
      } else {
        const result = await client.agents<{ status: "rejected"; message: string } | { status: "assigned" | "duplicate"; run: { id: string } }>({
          op: "delegate", ...input, ...(source.type === "task" ? { rowID: source.id } : { source }),
        });
        if (result.status === "rejected") setError(result.message);
        else setRun(result.run.id);
      }
      window.dispatchEvent(new Event("based:relations-changed"));
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t assign this task."); }
    finally { pending.current = false; setBusy(false); }
  }
  return <BasedDialog open title={run ? "Task assigned" : "Assign to agent"} busy={busy}
    testID="source-assignment" onClose={() => { if (!pending.current) close(); }}
    actions={<>
      <BasedButton label={run ? "Done" : "Cancel"} variant="ghost" onClick={close} disabled={busy} />
      {run ? <BasedButton label="Open run" variant="primary" onClick={() => {
        close();
        pushOpenLinks([linkOf({ type: "run", id: run })]);
      }} /> : <BasedButton label="Assign" variant="primary" busy={busy} disabled={!text.trim()} onClick={() => void assign()} />}
    </>}>
    {run ? <p role="status">{text}</p> : <>
      <p className="t-desc">{source.type === "task" ? "The agent receives this task and your instructions."
        : source.type === "mail" ? "Only your instructions are sent to the agent. The email stays in Mail."
        : "Your instructions create a task linked to this " + source.type + "."}</p>
      <BasedPicker label="Agent" options={options} value={agentID} defaultValue={MAIN_AGENT_ID} onChange={id => { if (!pending.current) setAgentID(id); }} />
      <BasedTextArea autoFocus label="Instructions" rows={4} value={text} onChange={setText} disabled={busy} />
      {error && <p role="alert">{error}</p>}
    </>}
  </BasedDialog>;
}
