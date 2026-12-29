// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kopf einer Sitzung, die an einer Aufgabe arbeitet: die Aufgabe als Link und „Add result to task“. Was hineinkommt,
// sieht und ändert man vorher.
import { isRunFinished, type CodingWork, type TranscriptItem } from "@based/brain";
import { BasedButton, BasedDialog, BasedTextArea } from "@based/ui/astryx";
import { useState } from "react";
import type { Navigate } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { useCodingTask } from "./work.js";

/** Was der Agent zuletzt sagte (nach seinem letzten Schritt, nicht die Zwischenmeldungen), als Vorschlag für das Ergebnis. */
export function lastAnswer(items: readonly TranscriptItem[]): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === "user") return "";
    if (it.kind === "assistant") {
      const text = it.turn.parts.findLast((p) => p.kind === "text" && p.text.trim());
      if (text?.kind === "text") return text.text.trim();
    }
  }
  return "";
}

export function SessionTask({ client, work, items, busy, onNavigate }: { client: StoreClient; work: CodingWork; items: readonly TranscriptItem[]; busy: boolean; onNavigate: Navigate | undefined }) {
  const task = useCodingTask(client, work.rowID);
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  if (!task) return null;
  const run = task.runs.find((r) => r.id === work.runID);
  const open = !!run && !isRunFinished(run.status);
  const save = () => {
    if (!draft?.trim() || saving) return;
    setSaving(true);
    setError(undefined);
    client.agents({ op: "handInCodingRun", runID: work.runID, result: draft }).then(() => { setDraft(undefined); onNavigate?.({ name: "page", id: work.rowID }); },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setSaving(false));
  };
  return (
    <div className="coding-actions" data-testid="coding-session-task">
      <span className="t-desc">{open ? "Working on" : run?.status === "done" ? "Result added to" : "Worked on"}</span>
      <BasedButton label={task.title || "Untitled"} ariaLabel={"Open task " + (task.title || "Untitled")} variant="ghost" onClick={() => onNavigate?.({ name: "page", id: work.rowID })} />
      {open ? <BasedButton label="Add result to task…" variant="secondary" disabled={busy} onClick={() => setDraft(lastAnswer(items))} /> : null}
      <BasedDialog open={draft !== undefined} onClose={() => setDraft(undefined)} title="Add result to task" subtitle={task.title} form busy={saving} testID="coding-hand-in" onSubmit={save}
        actions={<><BasedButton label="Cancel" variant="ghost" disabled={saving} onClick={() => setDraft(undefined)} /><BasedButton label="Add to task" variant="primary" keys="Mod+Enter" busy={saving} disabled={!draft?.trim()} onClick={save} /></>}>
        <BasedTextArea label="Result" value={draft ?? ""} onChange={setDraft} rows={8} hint="Goes into the task, which then moves to In review." {...(error ? { error } : {})} />
      </BasedDialog>
    </div>
  );
}
