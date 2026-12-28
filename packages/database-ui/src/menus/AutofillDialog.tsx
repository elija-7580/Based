// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Autofill with AI…“ mit Vorschau (14.12.2026): Anweisung (fertige wie AppFlowys AI Summary / AI Translate oder
// eigene), Umfang (nur leere Zellen oder alle), dann je Zeile alt → neu zum Abhaken, übernommen in EINEM Undo-Schritt.
// Vorher füllte der Menüpunkt alle Zeilen ohne Vorschau und überschrieb Werte (Befund 25.11., based-ki-review-interface).
import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { rowsOf, setPropertyAutofill, type Database, type PropertySchema, type WorkspaceStore } from "@based/core";
import { BasedButton, BasedCheck, BasedDialog, BasedField, BasedSwitcher } from "@based/ui/astryx";
import { applyAutofill, AUTOFILL_PRESETS, proposeAutofill, valueText, type AutofillProgress, type AutofillProposal, type AutofillWriter } from "../logic/autofill.js";

type Phase = { at: "setup" } | { at: "running"; progress: AutofillProgress } | { at: "review"; proposals: AutofillProposal[]; picked: Set<string>; failed?: { rows: number; reason: string } } | { at: "applied"; n: number; of: number };

const failedText = (f: { rows: number; reason: string }) => `${f.rows === 1 ? "1 row was" : `${f.rows} rows were`} not filled.${f.reason ? ` ${f.reason}` : ""}`;

export function AutofillDialog({ store, db, p, ai, onClose }: { store: WorkspaceStore; db: Database; p: PropertySchema; ai: AutofillWriter; onClose: () => void }) {
  // Gefragt wird für genau die Zeilen, die beim Öffnen gezählt wurden: Mehr hat niemand bestätigt.
  const rows = useMemo(() => rowsOf(store, db.id).filter((r) => r.props?.isTemplate !== true), [store, db.id]);
  const empty = useMemo(() => rows.filter((r) => !valueText(p, r.values?.[p.id]).trim()).length, [rows, p]);
  const [scope, setScope] = useState<"empty" | "all">(empty > 0 ? "empty" : "all");
  const [instruction, setInstruction] = useState(p.autofill?.instruction ?? "");
  // 14.12.2026: dieselbe Anweisung füllt künftig neue Zeilen selbst (KI-Spalte). Gespeichert wird beim Abschicken.
  const [auto, setAuto] = useState(p.autofill?.auto === true);
  const [autoSaved, setAutoSaved] = useState(false);
  const saveAuto = () => {
    if (auto !== (p.autofill?.auto === true)) setAutoSaved(true);
    if (auto !== (p.autofill?.auto === true) || (auto && instruction.trim() !== (p.autofill?.instruction ?? "")))
      setPropertyAutofill(store, db.id, p.id, { auto, instruction });
  };
  const [phase, setPhase] = useState<Phase>({ at: "setup" });
  const abort = useRef<AbortController | null>(null);
  const isText = p.type === "text";
  const count = scope === "empty" ? empty : rows.length;

  const suggest = () => {
    if (isText && !instruction.trim()) return;
    saveAuto();
    if (count === 0) { if (auto) onClose(); return; }
    const c = new AbortController();
    abort.current = c;
    setPhase({ at: "running", progress: { done: 0, total: count, filled: 0 } });
    let last: AutofillProgress | undefined;
    void proposeAutofill(store, db, p, ai, c.signal, { scope, instruction, rowIDs: rows.map((r) => r.id) }, (progress) => { last = progress; setPhase({ at: "running", progress }); }).then((proposals) => {
      setPhase({ at: "review", ...(last?.failed ? { failed: { rows: last.failed, reason: last.error ?? "" } } : {}), proposals, picked: new Set(proposals.map((x) => x.rowID)) });
    });
  };
  const apply = () => {
    if (phase.at !== "review") return;
    const n = applyAutofill(store, p, phase.proposals.filter((x) => phase.picked.has(x.rowID)));
    if (n < phase.picked.size) setPhase({ at: "applied", n, of: phase.picked.size });
    else onClose();
  };
  const toggle = (id: string, on: boolean) => setPhase((s) => {
    if (s.at !== "review") return s;
    const picked = new Set(s.picked);
    if (on) picked.add(id);
    else picked.delete(id);
    return { ...s, picked };
  });

  const actions = phase.at === "setup" ? (
    <>
      <BasedButton label="Cancel" variant="ghost" keys="Escape" onClick={onClose} />
      <BasedButton label={count === 0 && auto ? "Save" : `Suggest for ${count} ${count === 1 ? "row" : "rows"}`} variant="primary" keys="Mod+Enter"
        disabled={(count === 0 && !auto) || (isText && !instruction.trim())} onClick={suggest} />
    </>
  ) : phase.at === "running" ? (
    <BasedButton label="Stop" keys="Escape" onClick={() => abort.current?.abort()} />
  ) : phase.at === "applied" ? (
    <BasedButton label="Close" variant="primary" keys="Mod+Enter" onClick={onClose} />
  ) : (
    <>
      <BasedButton label="Discard suggestions" variant="ghost" keys="Escape" onClick={onClose} />
      {phase.failed && !phase.proposals.length ? <BasedButton label="Try again" variant="primary" keys="Mod+Enter" onClick={suggest} /> : null}
      {phase.proposals.length ? <BasedButton label={`Apply ${phase.picked.size}`} variant="primary" keys="Mod+Enter" disabled={phase.picked.size === 0} onClick={apply} /> : null}
    </>
  );

  // Außerhalb von .dbui-root: dessen „button { color: inherit }“ nähme dem primären Knopf die Schriftfarbe
  return createPortal(
    <BasedDialog open form width={520} busy={phase.at === "running"} onClose={() => { abort.current?.abort(); onClose(); }} title={`Autofill “${p.name}” with AI`}
      subtitle={phase.at === "applied" ? "One undo step takes it back." : phase.at === "review" ? `No row is changed until you apply. One undo step takes it all back.${autoSaved ? (auto ? " Filling new rows is already on." : " Filling new rows is already off.") : ""}` : "AI suggests a value for each row. You check them before anything changes."}
      {...(phase.at === "setup" ? { onSubmit: suggest } : phase.at === "review" ? { onSubmit: phase.failed && !phase.proposals.length ? suggest : apply } : phase.at === "applied" ? { onSubmit: onClose } : {})} actions={actions} testID="autofill-dialog">
      {phase.at === "setup" ? (
        <>
          <BasedField label={isText ? "Instruction" : "Extra guidance (optional)"} value={instruction} onChange={setInstruction} autoFocus
            placeholder={isText ? "e.g. Summarize the row in one sentence" : "e.g. Urgent means due this week"} />
          {isText ? (
            <span className="dbui-autofill-presets" role="group" aria-label="Ready-made instructions">
              {AUTOFILL_PRESETS.map((x) => <BasedButton key={x.label} label={x.label} variant="ghost" size="sm" onClick={() => setInstruction(x.instruction)} />)}
            </span>
          ) : null}
          <BasedSwitcher label="Which rows" value={scope} onChange={(v) => setScope(v as "empty" | "all")} fill testID="autofill-scope"
            items={[{ id: "empty", label: `Empty cells (${empty})` }, { id: "all", label: `All rows (${rows.length})` }]} />
          <BasedCheck label="Fill new rows automatically" checked={auto} onChange={setAuto}
            description="AI fills this column for every row added from now on, once it has a title." />
        </>
      ) : phase.at === "running" ? (
        <p role="status" aria-busy="true" data-testid="autofill-progress">{`Asking AI… ${phase.progress.done} of ${phase.progress.total}`}</p>
      ) : phase.at === "applied" ? (
        <p role="alert" data-testid="autofill-applied">{`${phase.n} of ${phase.of} applied. ${phase.of - phase.n === 1 ? "1 row was" : `${phase.of - phase.n} rows were`} changed in the meantime and kept ${phase.of - phase.n === 1 ? "its value" : "their values"}.`}</p>
      ) : phase.proposals.length === 0 ? (
        phase.failed ? <p role="alert" className="dbui-hint danger">{failedText(phase.failed)}</p> : <p role="status">No changes suggested.</p>
      ) : (<>
        {phase.failed ? <p role="alert" className="dbui-hint danger">{failedText(phase.failed)}</p> : null}
        <ul className="dbui-autofill-review" aria-label="Suggested values" data-testid="autofill-review">
          {phase.proposals.map((x) => (
            <li key={x.rowID}>
              <BasedCheck label={x.title} checked={phase.picked.has(x.rowID)} onChange={(on) => toggle(x.rowID, on)}
                description={x.before ? `${x.before} → ${x.after || "(empty)"}` : x.after || "(empty)"} />
            </li>
          ))}
        </ul>
      </>)}
    </BasedDialog>,
    document.body,
  );
}
