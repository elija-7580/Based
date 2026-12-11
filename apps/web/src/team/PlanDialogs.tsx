// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Plans: Dialoge zum Plan (11.12.2026, alles per Tastatur). „New plan“ (N) legt einen Entwurf aus einer
// eingebauten Vorlage an (brain graph.ts `PLAN_TEMPLATES`): Vorlage, Ziel (Pflicht), Name (sonst aus dem Ziel),
// Budget und Projekt. „Set budget“ (B) ändert das Budget eines Plans, auch während er läuft. Beide schicken mit ⌘↵ ab.
import { PLAN_TEMPLATES, type AgentPlanData, type AgentSnapshot, type Rec } from "@based/brain";
import { BasedButton, BasedDialog, BasedField, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { useState } from "react";
import type { StoreClient } from "../worker/client.js";
import { parseEuro, planNameFromGoal } from "./planGraph.js";

const NONE = "none";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const euro = (n: number) => `€${n.toFixed(2)}`;
/** Kurze Namen für den Umschalter; der ganze Name und die Beschreibung stehen darunter. */
const SHORT: Record<string, string> = { feature: "Feature", research: "Research", inbox: "Inbox" };
const BUDGET_HINT = "Steps run on the low model from 80 % and stop at 100 %.";

export interface NewPlanDialogProps {
  client: StoreClient;
  snap: AgentSnapshot;
  onClose: () => void;
  /** Der neue Entwurf: der Bereich wählt ihn aus. */
  onCreated: (id: string) => void;
}

export function NewPlanDialog({ client, snap, onClose, onCreated }: NewPlanDialogProps) {
  const [templateID, setTemplateID] = useState(PLAN_TEMPLATES[0]!.id);
  const [goal, setGoal] = useState("");
  const [name, setName] = useState("");
  const [budget, setBudget] = useState("");
  const [projectID, setProjectID] = useState(NONE);
  const [error, setError] = useState<{ field: "goal" | "budget" | "form"; message: string }>();
  const [busy, setBusy] = useState(false);
  const template = PLAN_TEMPLATES.find((t) => t.id === templateID) ?? PLAN_TEMPLATES[0]!;
  const projects = snap.projects.filter((p) => p.data.status === "active");
  const err = (field: "goal" | "budget") => (error?.field === field ? { error: error.message } : {});

  const create = () => {
    if (busy) return;
    if (!goal.trim()) return setError({ field: "goal", message: "Say what the plan should achieve." });
    const budgetEUR = parseEuro(budget);
    if (budgetEUR === undefined) return setError({ field: "budget", message: "Enter an amount in euros, like 5 or 2.50." });
    setBusy(true);
    const input = { name: name.trim() || planNameFromGoal(goal), goal: goal.trim(), ...(budgetEUR ? { budgetEUR } : {}), ...(projectID !== NONE ? { projectID } : {}) };
    client.agents<Rec<AgentPlanData>>({ op: "createPlanFromTemplate", templateID, input })
      .then((p) => { onClose(); onCreated(p.id); }, (e: unknown) => { setBusy(false); setError({ field: "form", message: message(e) }); });
  };

  return (
    <BasedDialog open onClose={onClose} title="New plan" subtitle="A draft from a template. You check the steps, then start it." form busy={busy} width={480} testID="team-plan-dialog" onSubmit={create}
      actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
        <BasedButton label="Create plan" variant="primary" onClick={create} busy={busy} keys="Mod+Enter" />
      </>}>
      <BasedSwitcher label="Template" items={PLAN_TEMPLATES.map((t) => ({ id: t.id, label: SHORT[t.id] ?? t.name }))} value={templateID} onChange={setTemplateID} fill testID="team-plan-template" />
      <p className="t-desc plan-template-desc" data-testid="team-plan-template-desc"><strong>{template.name}</strong> · {template.nodes.length} steps. {template.description}</p>
      <BasedField label="Goal" value={goal} onChange={(v) => { setGoal(v); setError(undefined); }} placeholder="Publish the launch post on Friday" autoFocus required {...err("goal")} onEnter={create} />
      <BasedField label="Name" value={name} onChange={setName} placeholder={goal.trim() ? planNameFromGoal(goal) : "Taken from the goal"} onEnter={create} />
      <BasedField label="Budget (€)" value={budget} onChange={(v) => { setBudget(v); setError(undefined); }} inputMode="decimal" placeholder="No limit" hint={BUDGET_HINT} {...err("budget")} onEnter={create} />
      {projects.length ? (
        <BasedPicker label="Project" options={[{ id: NONE, label: "None" }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} value={projectID} onChange={setProjectID} defaultValue={NONE} testID="team-plan-project" />
      ) : null}
      {error?.field === "form" ? <p className="t-desc plan-error" role="alert">{error.message}</p> : null}
    </BasedDialog>
  );
}

export interface BudgetDialogProps {
  client: StoreClient;
  planID: string;
  planName: string;
  spentEUR: number;
  /** Vorbelegung des Felds (bei „Raise budget“ ein Vorschlag über dem Verbrauchten). */
  initialEUR: number | undefined;
  /** Der Plan läuft: ein Budget unter dem Verbrauchten hielte die wartenden Schritte an. */
  started: boolean;
  onClose: () => void;
}

export function BudgetDialog({ client, planID, planName, spentEUR, initialEUR, started, onClose }: BudgetDialogProps) {
  const [value, setValue] = useState(initialEUR ? String(initialEUR) : "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = () => {
    if (busy) return;
    const budgetEUR = parseEuro(value);
    if (budgetEUR === undefined) return setError("Enter an amount in euros, like 5 or 2.50.");
    if (started && budgetEUR !== null && budgetEUR <= spentEUR) return setError(`${euro(spentEUR)} is already spent. Set more, or the waiting steps stay stopped.`);
    setBusy(true);
    client.agents({ op: "updatePlan", id: planID, patch: { budgetEUR: budgetEUR ?? 0 } }).then(onClose, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <BasedDialog open onClose={onClose} title={`Budget of ${planName}`} subtitle={`${euro(spentEUR)} spent so far.`} form busy={busy} width={480} testID="team-plan-budget-dialog" onSubmit={save}
      actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
        <BasedButton label="Save budget" variant="primary" onClick={save} busy={busy} keys="Mod+Enter" />
      </>}>
      <BasedField label="Budget (€)" value={value} onChange={(v) => { setValue(v); setError(undefined); }} inputMode="decimal" placeholder="No limit" autoFocus
        hint={`${BUDGET_HINT} Leave empty for no limit.`} {...(error ? { error } : {})} onEnter={save} />
    </BasedDialog>
  );
}
