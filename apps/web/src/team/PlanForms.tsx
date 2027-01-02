// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Plans: Formulare zum Plan (11.12.2026, alles per Tastatur). „New plan“ (N) legt einen Entwurf aus einer
// eingebauten Vorlage an (brain graph.ts `PLAN_TEMPLATES`): Vorlage, Ziel (Pflicht), Name (sonst aus dem Ziel),
// Budget und Projekt. „Set budget“ (B) ändert das Budget eines Plans, auch während er läuft. Beide schicken mit ⌘↵ ab.
import { guarded } from "../shell/ViewBoundary.js";
import { isReviewNode, PLAN_TEMPLATES, planDependencies, type AgentPlanData, type AgentSnapshot, type PlanNode, type Rec } from "@based/brain";
import { BasedButton, BasedCheck, BasedField, BasedInlineForm, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useRef, useState } from "react";
import type { StoreClient } from "../worker/client.js";
import { useClash } from "./edits.js";
import { parseEuro, planNameFromGoal } from "./planGraph.js";
import { reviewProblem } from "./planReviewModel.js";

const NONE = "none";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const euro = (n: number) => `€${n.toFixed(2)}`;
/** Kurze Namen für den Umschalter; der ganze Name und die Zahl der Schritte stehen darunter. */
const SHORT: Record<string, string> = { feature: "Feature", research: "Research", inbox: "Inbox", blank: "Blank" };
/** „Blank“: eigener Plan ohne Vorlage, ein Schritt aus dem Ziel; die Schritte baut man danach mit „Edit steps“ (E). */
const BLANK = { id: "blank", name: "Your own steps", description: "Starts with one step. Add more with Edit steps (E).", nodes: [{}] };
const BUDGET_HINT = "Steps run on the low model from 80 % and stop at 100 %.";

export interface NewPlanFormProps {
  client: StoreClient;
  snap: AgentSnapshot;
  onClose: () => void;
  /** Der neue Entwurf: der Bereich wählt ihn aus. */
  onCreated: (id: string) => void;
}

export const NewPlanForm = guarded("NewPlanForm", NewPlanFormContent);
function NewPlanFormContent({ client, snap, onClose, onCreated }: NewPlanFormProps) {
  const [templateID, setTemplateID] = useState(PLAN_TEMPLATES[0]!.id);
  const [goal, setGoal] = useState("");
  const [name, setName] = useState("");
  const [budget, setBudget] = useState("");
  const [projectID, setProjectID] = useState(NONE);
  const [error, setError] = useState<{ field: "goal" | "budget" | "form"; message: string }>();
  const [busy, setBusy] = useState(false);
  const template = templateID === BLANK.id ? BLANK : PLAN_TEMPLATES.find((t) => t.id === templateID) ?? PLAN_TEMPLATES[0]!;
  const projects = snap.projects.filter((p) => p.data.status === "active");
  const err = (field: "goal" | "budget") => (error?.field === field ? { error: error.message } : {});

  const create = () => {
    if (busy) return;
    if (!goal.trim()) return setError({ field: "goal", message: "Say what the plan should achieve." });
    const budgetEUR = parseEuro(budget);
    if (budgetEUR === undefined) return setError({ field: "budget", message: "Enter an amount in euros, like 5 or 2.50." });
    setBusy(true);
    const input = { name: name.trim() || planNameFromGoal(goal), goal: goal.trim(), ...(budgetEUR ? { budgetEUR } : {}), ...(projectID !== NONE ? { projectID } : {}) };
    const made = templateID === BLANK.id
      ? client.agents<Rec<AgentPlanData>>({ op: "createPlan", input: { ...input, nodes: [{ id: "step-1", title: input.name }] } })
      : client.agents<Rec<AgentPlanData>>({ op: "createPlanFromTemplate", templateID, input });
    made
      .then((p) => { onClose(); onCreated(p.id); }, (e: unknown) => { setBusy(false); setError({ field: "form", message: message(e) }); });
  };

  return (
    <BasedInlineForm onClose={onClose} title="New plan" busy={busy} testID="team-plan-form" onSubmit={create}
      actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
        <BasedButton label="Create plan" variant="primary" onClick={create} busy={busy} keys="Mod+Enter" />
      </>}>
      <BasedSwitcher label="Template" items={[...PLAN_TEMPLATES.map((t) => ({ id: t.id, label: SHORT[t.id] ?? t.name })), { id: BLANK.id, label: SHORT.blank! }]} value={templateID} onChange={setTemplateID} fill testID="team-plan-template" />
      <p className="t-desc plan-template-desc" title={template.description} data-testid="team-plan-template-desc">{template.name}{template.id === BLANK.id ? "" : ` · ${template.nodes.length} steps`}</p>
      <BasedField label="Goal" value={goal} onChange={(v) => { setGoal(v); setError(undefined); }} placeholder="Publish the launch post on Friday" autoFocus required {...err("goal")} onEnter={create} />
      <BasedField label="Name" value={name} onChange={setName} placeholder={goal.trim() ? planNameFromGoal(goal) : "Taken from the goal"} onEnter={create} />
      <BasedField label="Budget (€)" value={budget} onChange={(v) => { setBudget(v); setError(undefined); }} inputMode="decimal" placeholder="No limit" {...(budget.trim() ? { hint: BUDGET_HINT } : {})} {...err("budget")} onEnter={create} />
      {projects.length ? (
        <BasedPicker label="Project" options={[{ id: NONE, label: "No project" }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} value={projectID} onChange={setProjectID} defaultValue={NONE} testID="team-plan-project" />
      ) : null}
      {error?.field === "form" ? <p className="t-desc plan-error" role="alert">{error.message}</p> : null}
    </BasedInlineForm>
  );
}

export interface BudgetFormProps {
  client: StoreClient;
  planID: string;
  spentEUR: number;
  /** Vorbelegung des Felds (bei „Raise budget“ ein Vorschlag über dem Verbrauchten). */
  initialEUR: number | undefined;
  /** Der Plan läuft: ein Budget unter dem Verbrauchten hielte die wartenden Schritte an. */
  started: boolean;
  onClose: () => void;
}

export const BudgetForm = guarded("BudgetForm", BudgetFormContent);
function BudgetFormContent({ client, planID, spentEUR, initialEUR, started, onClose }: BudgetFormProps) {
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
    <BasedInlineForm onClose={onClose} title="Budget" {...(spentEUR ? { subtitle: `${euro(spentEUR)} spent` } : {})} busy={busy} testID="team-plan-budget-form" onSubmit={save}
      actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
        <BasedButton label="Save budget" variant="primary" onClick={save} busy={busy} keys="Mod+Enter" />
      </>}>
      <BasedField label="Budget (€)" value={value} onChange={(v) => { setValue(v); setError(undefined); }} inputMode="decimal" placeholder="No limit" autoFocus
        {...(value.trim() ? { hint: BUDGET_HINT } : {})} {...(error ? { error } : {})} onEnter={save} />
    </BasedInlineForm>
  );
}

// MARK: Schritte frei bauen (Codex-Review F17, 13.12.2026)

/** Ein Schritt, wie das Formular ihn bearbeitet. */
export interface StepDraft {
  id: string;
  title: string;
  instructions: string;
  agentID: string;
  dependsOn: string[];
  /** Abnahmekriterien, eines je Zeile. */
  acceptance?: string;
  /** Unabhängige Prüfung der Schritte, auf die er wartet (ADR 0020). */
  review?: boolean;
}

const MAIN = "main";

/** Knoten → Entwürfe (Agent leer = Hauptagent). */
export function stepsFromNodes(nodes: readonly PlanNode[]): StepDraft[] {
  return nodes.map((n) => ({
    id: n.id, title: n.title, instructions: n.instructions ?? "", agentID: n.agentID ?? MAIN, dependsOn: planDependencies(n),
    ...(n.acceptance?.length ? { acceptance: n.acceptance.join("\n") } : {}), ...(isReviewNode(n) ? { review: true } : {}),
  }));
}

const criteriaOf = (s: StepDraft): string[] => [...new Set((s.acceptance ?? "").split("\n").map((line) => line.trim()).filter(Boolean))];

/**
 * Entwürfe → Knoten: leere Schritte fallen weg, Abhängigkeiten auf entfernte Schritte auch; Rolle und Welle bleiben.
 * Die Sperreinträge der Prüfschritte setzt der Store beim Speichern neu. Wer die Prüfung abwählt, gibt auch ihre Rolle ab.
 */
export function nodesFromSteps(steps: readonly StepDraft[], before: readonly PlanNode[] = []): PlanNode[] {
  const kept = steps.filter((s) => s.title.trim());
  const ids = new Set(kept.map((s) => s.id));
  return kept.map((s) => {
    const old = before.find((n) => n.id === s.id);
    const deps = s.dependsOn.filter((d) => d !== s.id && ids.has(d));
    const { dependsOn: _d, agentID: _a, instructions: _i, acceptance: _c, review: reviewed, role, ...rest } = old ?? ({} as PlanNode);
    const acceptance = criteriaOf(s);
    return {
      ...rest, id: s.id, title: s.title.trim(), ...(role && (s.review || !reviewed) ? { role } : {}),
      ...(s.instructions.trim() ? { instructions: s.instructions.trim() } : {}), ...(s.agentID !== MAIN ? { agentID: s.agentID } : {}), ...(deps.length ? { dependsOn: deps } : {}),
      ...(acceptance.length ? { acceptance } : {}), ...(s.review ? { review: true as const } : {}),
    };
  });
}

/** Angaben ohne Titel: kein leerer Schritt, er fiele sonst beim Speichern still weg (Prüfung 26.12.2026, C05-5). */
export const isUnnamed = (s: StepDraft) => !s.title.trim() && (!!s.instructions.trim() || !!s.acceptance?.trim() || !!s.review);

/** Neue Kennung „step-N“, frei im Plan und nicht unter `used`: Die eines entfernten Schritts trüge dessen Rolle und Welle weiter. */
export function nextStepID(steps: readonly StepDraft[], used: ReadonlySet<string> = new Set()): string {
  let n = steps.length + 1;
  while (used.has(`step-${n}`) || steps.some((s) => s.id === `step-${n}`)) n += 1;
  return `step-${n}`;
}

/**
 * Die eigenen Änderungen auf den Stand legen, der inzwischen woanders gespeichert wurde (Astra Runde 2, E5-009): Neue Schritte
 * kommen dazu, fremde Änderungen an unberührten Angaben gelten. `clashes`: was beide verschieden geändert haben (eigenes gilt).
 */
export function mergeSteps(start: readonly StepDraft[], latest: readonly StepDraft[], own: readonly StepDraft[]): { steps: StepDraft[]; clashes: string[] } {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const by = (list: readonly StepDraft[], id: string) => list.find((s) => s.id === id);
  // Derselbe freie Name „step-N“ kann inzwischen auch woanders vergeben sein: dann heißt der eigene anders.
  const taken = new Set([...latest, ...own].map((s) => s.id)), renamed = new Map<string, string>();
  for (const s of own) if (!by(start, s.id) && by(latest, s.id)) {
    const id = nextStepID(own, taken);
    taken.add(id);
    renamed.set(s.id, id);
  }
  const mine = own.map((s) => ({ ...s, id: renamed.get(s.id) ?? s.id, dependsOn: s.dependsOn.map((d) => renamed.get(d) ?? d) }));
  const clashes: string[] = [];
  const steps: StepDraft[] = [];
  mine.forEach((s, i) => {
    const old = by(start, s.id), now = by(latest, s.id);
    if (!old) { steps.push(s); return; }
    if (!now) {
      if (same(old, s)) return;
      clashes.push(`Step ${i + 1}`);
      steps.push(s);
      return;
    }
    const pick = <K extends keyof StepDraft>(k: K): StepDraft[K] => {
      if (same(s[k], old[k])) return now[k];
      if (!same(now[k], old[k]) && !same(now[k], s[k])) clashes.push(`Step ${i + 1}`);
      return s[k];
    };
    const acceptance = pick("acceptance"), review = pick("review");
    steps.push({
      id: s.id, title: pick("title"), instructions: pick("instructions"), agentID: pick("agentID"), dependsOn: pick("dependsOn"),
      ...(acceptance ? { acceptance } : {}), ...(review ? { review } : {}),
    });
  });
  for (const now of latest) {
    const old = by(start, now.id);
    if (by(mine, now.id)) continue;
    if (!old) steps.push(now);
    else if (!same(old, now)) clashes.push(now.title || "A removed step");
  }
  return { steps, clashes: [...new Set(clashes)] };
}

export const PlanStepsForm = guarded("PlanStepsForm", PlanStepsFormContent);
function PlanStepsFormContent({ client, snap, plan, onClose }: { client: StoreClient; snap: AgentSnapshot; plan: Rec<AgentPlanData>; onClose: () => void }) {
  const [start] = useState(() => stepsFromNodes(plan.data.nodes));
  const [steps, setSteps] = useState<StepDraft[]>(() => (start.length ? start : [{ id: "step-1", title: "", instructions: "", agentID: MAIN, dependsOn: [] }]));
  /** Jede Kennung, die es in diesem Formular schon gab (Astra Runde 2, E5-028). */
  const used = useRef(new Set(steps.map((s) => s.id)));
  const clash = useClash();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const agents = [{ id: MAIN, label: "Main agent" }, ...(snap.agents ?? []).map((a) => ({ id: a.id, label: a.name }))];
  const change = (i: number, patch: Partial<StepDraft>) => { setSteps((all) => all.map((s, k) => (k === i ? { ...s, ...patch } : s))); setError(undefined); };
  const add = () => {
    const id = nextStepID(steps, used.current);
    used.current.add(id);
    // Ein neuer Schritt wartet zunächst auf den letzten (häufigster Fall: nacheinander); abwählbar
    setSteps((all) => [...all, { id, title: "", instructions: "", agentID: MAIN, dependsOn: all.length ? [all[all.length - 1]!.id] : [] }]);
  };
  const remove = (i: number) => setSteps((all) => all.filter((_, k) => k !== i).map((s) => ({ ...s, dependsOn: s.dependsOn.filter((d) => d !== all[i]!.id) })));
  const save = () => {
    if (busy) return;
    const unnamed = steps.findIndex(isUnnamed);
    if (unnamed >= 0) return setError(`Step ${unnamed + 1} needs a title.`);
    if (!steps.some((s) => s.title.trim())) return setError("Give at least one step a title.");
    const latest = stepsFromNodes(plan.data.nodes);
    const merged = mergeSteps(start, latest, steps);
    const both = clash(merged.clashes, latest);
    if (both) return setError(both);
    const nodes = nodesFromSteps(merged.steps, plan.data.nodes);
    const review = reviewProblem(nodes, snap, plan.data.projectID);
    if (review) return setError(review);
    setBusy(true);
    client.agents({ op: "updatePlan", id: plan.id, patch: { nodes } }).then(onClose, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <BasedInlineForm onClose={onClose} title="Edit steps" busy={busy} unsaved={JSON.stringify(nodesFromSteps(steps)) !== JSON.stringify(nodesFromSteps(start)) || steps.some(isUnnamed)} testID="team-plan-steps-form" onSubmit={save}
      actions={<>
        <BasedButton label="Add step" variant="ghost" onClick={add} disabled={busy} />
        <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
        <BasedButton label="Save steps" variant="primary" onClick={save} busy={busy} keys="Mod+Enter" />
      </>}>
      {steps.map((s, i) => {
        const others = steps.filter((o) => o.id !== s.id && o.title.trim());
        return (
          <fieldset key={s.id} className="plan-step-edit" data-testid="team-plan-step">
            <legend className="t-meta">{`Step ${i + 1}`}</legend>
            <BasedField label="Title" value={s.title} onChange={(v) => change(i, { title: v })} placeholder="Write the outline" {...(i === 0 ? { autoFocus: true } : {})} />
            <BasedPicker label="Agent" options={agents} value={s.agentID} onChange={(v) => change(i, { agentID: v })} defaultValue={MAIN} />
            <BasedTextArea label="Instructions" value={s.instructions} onChange={(v) => change(i, { instructions: v })} rows={2} placeholder="What this step should do and hand on" />
            <BasedTextArea label="Acceptance criteria" value={s.acceptance ?? ""} onChange={(v) => change(i, { acceptance: v })} rows={2} placeholder="One per line, like: Every total matches its invoice" />
            {others.length || s.review ? (
              <BasedCheck label="Independent review" description="Checks the steps it waits for. Later steps wait until every criterion is met."
                checked={!!s.review} onChange={(on) => change(i, { review: on })} />
            ) : null}
            {others.length ? (
              <span className="plan-step-deps" role="group" aria-label={`Step ${i + 1} waits for`}>
                <span className="t-meta">Waits for</span>
                {others.map((o) => <BasedCheck key={o.id} label={o.title} checked={s.dependsOn.includes(o.id)} onChange={(on) => change(i, { dependsOn: on ? [...s.dependsOn, o.id] : s.dependsOn.filter((d) => d !== o.id) })} />)}
              </span>
            ) : null}
            {steps.length > 1 ? <span className="plan-step-remove"><BasedButton label="Remove step" ariaLabel={`Remove step ${i + 1}`} variant="ghost" onClick={() => remove(i)} disabled={busy} /></span> : null}
          </fieldset>
        );
      })}
      {error ? <p className="t-desc plan-error" role="alert">{error}</p> : null}
    </BasedInlineForm>
  );
}
