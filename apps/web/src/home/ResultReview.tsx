// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ergebnis eines beendeten Laufs mit Notizen an einzelnen Stellen (11.12.2026, Vorbild Orcas „Review AI output“):
// jede Zeile hat „Note“; die Notiz steht unter der Zeile, bis „Send follow-up“ in der Nachfrage-Box sie zusammen an den
// Agenten schickt (./resultNotes.ts). ⌘↵ übernimmt eine Notiz, Esc verwirft die Eingabe.
import { BasedButton, BasedTextArea } from "@based/ui/astryx";
import { useState } from "react";
import { resultParts, type ResultNote } from "./resultNotes.js";

export interface ResultReviewProps {
  result: string;
  notes: readonly ResultNote[];
  onChange: (notes: ResultNote[]) => void;
}

export function ResultReview({ result, notes, onChange }: ResultReviewProps) {
  const parts = resultParts(result);
  const [editing, setEditing] = useState<number>();
  const [draft, setDraft] = useState("");
  const noteAt = (i: number) => notes.find((n) => n.part === i);
  const start = (i: number) => { setEditing(i); setDraft(noteAt(i)?.note ?? ""); };
  const save = () => {
    if (editing === undefined) return;
    const rest = notes.filter((n) => n.part !== editing);
    onChange(draft.trim() ? [...rest, { part: editing, quote: parts[editing] ?? "", note: draft.trim() }] : rest);
    setEditing(undefined);
  };
  const remove = (i: number) => onChange(notes.filter((n) => n.part !== i));

  return (
    <ol className="result-parts" aria-label="Result" data-testid="agent-result">
      {parts.map((p, i) => {
        const note = noteAt(i);
        return (
          <li key={i} className="result-part" data-noted={note ? "" : undefined}>
            <span className="result-part-line">
              <span className="result-part-text">{p}</span>
              {editing === i ? null : <BasedButton label={note ? "Edit note" : "Note"} variant="ghost" ariaLabel={`${note ? "Edit the note on" : "Add a note on"} line ${i + 1}`} onClick={() => start(i)} />}
            </span>
            {editing === i ? (
              <form className="result-note-edit" onSubmit={(e) => { e.preventDefault(); save(); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); save(); }
                  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(undefined); }
                }}>
                <BasedTextArea label={`Note on line ${i + 1}`} value={draft} onChange={setDraft} rows={2} autoFocus placeholder="What should change here?" />
                <span className="task-actions">
                  <BasedButton label="Cancel" variant="ghost" onClick={() => setEditing(undefined)} />
                  <BasedButton label="Add note" keys="Mod+Enter" onClick={save} />
                </span>
              </form>
            ) : note ? (
              <span className="result-note" data-testid="result-note">
                <span className="t-desc result-note-text">{note.note}</span>
                <BasedButton label="Remove" variant="ghost" ariaLabel={`Remove the note on line ${i + 1}`} onClick={() => remove(i)} />
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
