// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { domain } from "@based/brain";
import { timecode, type TranscriptSegment } from "@based/core";
import { BasedButton, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { readDeadline } from "../shell/readDeadline.js";
import type { StoreClient } from "../worker/client.js";

export interface Passage {
  speaker: string;
  segments: readonly TranscriptSegment[];
}

interface Result { taskID: string; title: string; created: boolean; stamp: string }

/** The quote and timestamp are read-only. Editing the task title never edits the transcript. */
export function TranscriptTask({ client, callID, passage, close, openTask }: {
  client: StoreClient; callID: string; passage: Passage; close: () => void; openTask: (id: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const source = passage.segments[index]!;
  const [title, setTitle] = useState("");
  const [contacts, setContacts] = useState<domain.CallContact[]>();
  const [personID, setPersonID] = useState("");
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { failed, setFailed, retry, attempt } = useRetry();
  useEffect(() => {
    let live = true;
    setFailed(false);
    void readDeadline(client.calls<domain.CallContact[]>({ op: "contacts", id: callID })).then(
      (people) => { if (live) setContacts(people); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [client, callID, attempt, setFailed]);

  const contact = contacts?.find((c) => c.id === personID);
  async function submit() {
    if (!title.trim() || busy || result) return;
    setError("");
    setBusy(true);
    try {
      const saved = await client.calls<Result>({
        op: "followUp", id: callID, quote: source.t, segmentID: source.id, title,
        ...(contact ? { contact: { id: contact.id, email: contact.email } } : {}),
      });
      setResult(saved);
      window.dispatchEvent(new Event("based:relations-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save the task. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BasedDialog open form title={result ? (result.created ? "Task created" : "Already linked to a task") : "Task from transcript"}
      onClose={close} onSubmit={() => void submit()} busy={busy} testID="transcript-task"
      actions={<>
        <BasedButton label={result ? "Done" : "Cancel"} variant="ghost" onClick={close} disabled={busy} />
        {result ? <BasedButton variant="primary" label="Open task" onClick={() => { close(); openTask(result.taskID); }} /> :
          <BasedButton variant="primary" label="Create task" keys="Mod+Enter" disabled={!title.trim()} busy={busy} onClick={() => void submit()} />}
      </>}>
      {!result && !busy && passage.segments.length > 1 ? (
        <BasedPicker label="Passage" value={String(index)} onChange={(v) => { setIndex(Number(v)); setError(""); }}
          options={passage.segments.map((s, i) => ({ id: String(i), label: timecode(s.s), description: s.t.length > 55 ? s.t.slice(0, 54) + "…" : s.t }))} />
      ) : null}
      <blockquote className="call-quote">
        <strong className="t-label">{passage.speaker} · {timecode(source.s)}</strong>
        <p>{source.t}</p>
      </blockquote>
      {result ? <p className="call-result" role="status">{result.title}</p> : <>
        <BasedField label="Task title" value={title} onChange={setTitle} autoFocus disabled={busy} error={error} onEnter={() => void submit()} />
        {failed ? <LoadProblem what="meeting contacts" retry={retry} /> :
          !contacts ? <p className="t-desc" role="status">Looking up attendees…</p> :
          contacts.length > 0 && !busy ? <>
            <BasedPicker label="Link contact" value={personID} defaultValue="" onChange={setPersonID}
              options={[{ id: "", label: "None" }, ...contacts.map((c) => ({ id: c.id, label: c.name || c.email, description: c.email }))]} />
            {contact ? <p className="call-result t-desc">The task and this meeting will appear on the contact for {contact.email}.</p> : null}
          </> : !busy ? <p className="t-desc">The task will link to this meeting only. To link a contact, add their email under Details → Edit attendees.</p> : null}
      </>}
    </BasedDialog>
  );
}
