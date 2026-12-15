// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Projekt bearbeiten (Codex-Review F22, 13.12.2026): Name, Ziel, Stand und Budget standen im Record und waren für
// Agenten über `update_project` änderbar, für Menschen nur über den Hauptagenten. Jetzt direkt in der Projektseite
// (Taste E), über dieselbe Aktion `updateProject` wie die Einstellungen.
import { guarded } from "../shell/ViewBoundary.js";
import type { ProjectData, ProjectStatus, Rec } from "@based/brain";
import { BasedButton, BasedDialog, BasedField, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useState } from "react";
import type { StoreClient } from "../worker/client.js";

const STATUSES: Array<{ id: ProjectStatus; label: string }> = [{ id: "active", label: "Active" }, { id: "paused", label: "Paused" }, { id: "done", label: "Done" }];

/** Budget aus der Eingabe: leer = keins, sonst Euro ≥ 0 (Komma oder Punkt). `undefined` = ungültig. */
export function parseBudget(text: string): number | null | undefined {
  const t = text.trim().replace(/€/g, "").replace(",", ".").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
}

export const ProjectEditDialog = guarded("ProjectEditDialog", ProjectEditDialogContent);
function ProjectEditDialogContent({ client, project, onClose }: { client: StoreClient; project: Rec<ProjectData>; onClose: () => void }) {
  const [name, setName] = useState(project.name);
  const [goal, setGoal] = useState(project.data.goal ?? "");
  const [status, setStatus] = useState<ProjectStatus>(project.data.status);
  const [budget, setBudget] = useState(project.data.budgetEUR !== undefined ? String(project.data.budgetEUR) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const budgetValue = parseBudget(budget);
  const save = () => {
    if (!name.trim()) return setError("Give the project a name.");
    if (budgetValue === undefined) return;
    setBusy(true);
    const patch = { name: name.trim(), goal: goal.trim(), status, budgetEUR: budgetValue };
    client.agents({ op: "updateProject", id: project.id, patch }).then(onClose, (e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); });
  };
  return (
    <BasedDialog open onClose={onClose} title="Edit project" subtitle={project.name} form busy={busy} onSubmit={save} testID="project-edit-dialog"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} /><BasedButton label="Save" variant="primary" keys="Mod+Enter" busy={busy} onClick={save} /></>}>
      <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} autoFocus required {...(error ? { error } : {})} />
      <BasedTextArea label="Goal" value={goal} onChange={setGoal} rows={3} placeholder="What this project is for and when it's done" />
      <BasedSwitcher label="Status" items={STATUSES} value={status} onChange={(v) => setStatus(v as ProjectStatus)} testID="project-edit-status" />
      <BasedField label="Budget (€)" value={budget} onChange={setBudget} inputMode="decimal" placeholder="No limit"
        {...(budgetValue === undefined ? { error: "Enter an amount like 20 or 12.50, or leave it empty." } : {})} />
    </BasedDialog>
  );
}
