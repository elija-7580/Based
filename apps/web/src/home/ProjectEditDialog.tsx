// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Projekt bearbeiten (Codex-Review F22, 13.12.2026): Name, Ziel, Stand und Budget standen im Record und waren für
// Agenten über `update_project` änderbar, für Menschen nur über den Hauptagenten. Jetzt direkt in der Projektseite
// (Taste E), über dieselbe Aktion `updateProject` wie die Einstellungen.
import { guarded } from "../shell/ViewBoundary.js";
import type { ProjectData, ProjectStatus, Rec } from "@based/brain";
import { BasedButton, BasedCheck, BasedDialog, BasedField, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useState } from "react";
import "./home.css";
import { useBackgroundWork } from "./BackgroundWork.js";
import type { StoreClient } from "../worker/client.js";
import { PROJECT_RULES, projectRuleError, toggleProjectRule } from "./projectPolicy.js";

const STATUSES: Array<{ id: ProjectStatus; label: string }> = [{ id: "active", label: "Active" }, { id: "paused", label: "Paused" }, { id: "done", label: "Done" }];

/** Budget aus der Eingabe: leer = keins, sonst Euro ≥ 0 (Komma oder Punkt). `undefined` = ungültig. */
export function parseBudget(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const t = text.trim().replace(/^(?:€\s*)|(?:\s*€)$/, "").replace(",", ".");
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) && Number.isSafeInteger(Math.round(n * 100)) ? n : undefined;
}

export const ProjectEditDialog = guarded("ProjectEditDialog", ProjectEditDialogContent);
function ProjectEditDialogContent({ client, project, onClose }: { client: StoreClient; project: Rec<ProjectData>; onClose: () => void }) {
  const [initial] = useState(project);
  const initialRules = initial.data.permissions ?? "";
  const background = useBackgroundWork();
  const [backgroundTasks, setBackgroundTasks] = useState(initial.data.backgroundTasks === true);
  const backgroundChanged = backgroundTasks !== (initial.data.backgroundTasks === true);
  const [autoReview, setAutoReview] = useState(initial.data.autoReview === true);
  const [rules, setRules] = useState(initialRules);
  const [advanced, setAdvanced] = useState(initialRules.split("\n").some((s) => s.trim() && !PROJECT_RULES.some((r) => r.line === s)));
  const rulesChanged = rules !== initialRules;
  const ruleError = rulesChanged && (project.data.permissions ?? "") !== initialRules
    ? "The project rules changed elsewhere. Reopen this dialog to edit the latest rules."
    : rulesChanged ? projectRuleError(rules) : undefined;
  const json = rules.trimStart().startsWith("{");
  const [name, setName] = useState(project.name);
  const [goal, setGoal] = useState(project.data.goal ?? "");
  const [status, setStatus] = useState<ProjectStatus>(project.data.status);
  const initialBudget = String(initial.data.budgetEUR ?? "");
  const [budget, setBudget] = useState(initialBudget);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const budgetValue = parseBudget(budget);
  const invalid = (backgroundChanged && backgroundTasks && !background.data?.enabled) || (budget !== initialBudget && budgetValue === undefined) || ruleError !== undefined;
  const save = () => {
    if (!name.trim()) return setError("Give the project a name.");
    if (busy || invalid) return;
    setBusy(true);
    const patch = {
      ...(name.trim() !== initial.name ? { name: name.trim() } : {}),
      ...(goal !== (initial.data.goal ?? "") ? { goal: goal.trim() } : {}),
      ...(status !== initial.data.status ? { status } : {}),
      ...(budget !== initialBudget && budgetValue !== undefined ? { budgetEUR: budgetValue } : {}),
      ...(backgroundChanged ? { backgroundTasks } : {}),
      ...(autoReview !== (initial.data.autoReview === true) ? { autoReview } : {}),
      ...(rulesChanged ? { permissions: rules } : {}),
    };
    client.agents({ op: "updateProject", id: project.id, patch }).then(onClose, (e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); });
  };
  return (
    <BasedDialog open onClose={onClose} title="Edit project" subtitle={project.name} form busy={busy} onSubmit={save} testID="project-edit-dialog"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} /><BasedButton label="Save" variant="primary" keys="Mod+Enter" busy={busy} disabled={invalid} onClick={save} /></>}>
      <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} autoFocus required {...(error ? { error } : {})} />
      <BasedTextArea label="Goal" value={goal} onChange={setGoal} rows={3} placeholder="What this project is for and when it's done" />
      <BasedSwitcher label="Status" items={STATUSES} value={status} onChange={(v) => setStatus(v as ProjectStatus)} testID="project-edit-status" />
      <BasedField label="Budget (€)" value={budget} onChange={setBudget} inputMode="decimal" placeholder="No limit"
        hint="Monthly limit for the main agent and all specialists in this project. Enter 0 to stop paid runs or leave blank for no project limit."
        {...(budget !== initialBudget && budgetValue === undefined ? { error: "Enter an amount like 20 or 12.50, or leave it empty." } : {})} />
      <section className="panel-box" aria-label="Background work">
        <BasedCheck label="Run project requests on the server" checked={backgroundTasks} disabled={!backgroundTasks && !background.data?.enabled} onChange={setBackgroundTasks} />
        <span className="t-desc">{background.data?.enabled ? "The server handles new requests while this app is closed. Switching this off pauses pending server work." :
          background.error ?? (!background.target ? "Connect this workspace under Sync & server first." : "Enable a server model in Agents & AI to run tasks in the background.")}</span>
      </section>
      <section className="panel-box" aria-label="Result review">
        <BasedCheck label="Review results automatically" checked={autoReview} onChange={setAutoReview} />
        <span className="t-desc">The main agent checks results against your goal and suggests the next step. This uses the project budget. You decide what happens next.</span>
      </section>
      <section className="panel-box project-rules" aria-label="Agent permissions">
        <strong>Agent permissions</strong>
        <span className="t-desc">These rules apply to this project. A block always takes priority.</span>
        {!json && PROJECT_RULES.map(({ label, line }) => (
          <BasedCheck key={line} label={label} checked={rules.split("\n").includes(line)}
            onChange={(checked) => setRules((current) => toggleProjectRule(current, line, checked))} />
        ))}
        {!json && <span><BasedButton label={advanced ? "Hide rules" : "Edit rules"} variant="ghost" onClick={() => setAdvanced(!advanced)} /></span>}
        {advanced || json || ruleError ? (
          <BasedTextArea label="Project rules" value={rules} onChange={setRules} rows={4}
            hint={json ? "Keep the JSON format or replace it with one rule per line." : "One rule per line, e.g. ask based.create_page or deny based.drive_read."}
            {...(ruleError ? { error: ruleError } : {})} />
        ) : null}
      </section>
    </BasedDialog>
  );
}
