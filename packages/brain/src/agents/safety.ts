// BSD-196 / ADR 0013 §3: Sicherheitsstufen. Umkehrbar und billig → sofort mit Undo; kostet Geld oder wirkt nach
// außen → Vorschlag; unsicher → Rückfrage. Die Schwellen hängen an den Berechtigungsmodi (wie im Composer:
// Ask / Ask before edits / Work freely), an Regeln (BSD-160, permissions.ts) und am Budget des Agenten.
// Agenten-Graph: `plan_graph` startet viele Läufe auf einmal – er ist immer ein Vorschlag (auch in „Work freely“ und
// mit Erlaubt-Regel) und läuft erst nach „Go ahead“. Ebenso `trash_project`: die Karte ist die eine Rückfrage vor dem
// Löschen, deshalb fragt auch eine geringe Sicherheit nicht zusätzlich vorher.
import type { PermissionMode } from "../engine.js";
import { validatePlan } from "./graph.js";
import { graphNodes, type PlannedAction, type ValidPlan } from "./plan.js";
import type { Decision, TaskData } from "./task.js";

/** Art einer Aktion für Modus und Regeln. */
export type ActionCategory = "read" | "create" | "edit" | "cost";

export function categoryOf(a: PlannedAction): ActionCategory {
  switch (a.type) {
    case "answer": case "ask": return "read";
    case "create_page": case "create_task": case "schedule": return "create";
    // schreibt in eine bestehende Projektseite
    case "file_to_project": case "update_project": case "trash_project": return "edit";
    case "spawn_agent": case "plan_graph": return "cost";
  }
}

/** Läuft nie ohne Zustimmung an der Karte, egal welcher Modus oder welche Erlaubt-Regel gilt. */
export const ALWAYS_ASKS: ReadonlySet<PlannedAction["type"]> = new Set(["plan_graph", "trash_project"]);

/** Geschätzte Kosten einer Aktion (€): Angabe des Modells, sonst Standard je Agent bzw. je Schritt. */
export function estimateOf(a: PlannedAction, defaultEstimateEUR = 0): number {
  if (a.type === "spawn_agent") return a.estimateEUR ?? defaultEstimateEUR;
  if (a.type === "plan_graph") return a.estimateEUR ?? defaultEstimateEUR * a.nodes.length;
  return 0;
}

/** Regel-Urteil für eine Aktion (`based.<aktion>`), `undefined` = keine Regel greift. */
export type RuleDecider = (a: PlannedAction) => { effect: "allow" | "ask" | "deny"; reason: string } | undefined;

export interface SafetyContext {
  mode: PermissionMode;
  rules?: RuleDecider | undefined;
  /** Der Besitzer hat „vor Änderungen fragen“ für alle gesetzt: eine Erlaubt-Regel hebt die Modus-Frage nicht auf. */
  fixedMode?: boolean;
  /** Unter dieser Sicherheit fragt die Karte nach (Standard 0.5). */
  minConfidence?: number;
  /** Was ein Unteragent pro Auftrag ohne Bestätigung kosten darf (€); `undefined` = kein Limit. */
  perTaskEUR?: number | undefined;
  /** Was vom Monatsbudget des Agenten übrig ist (€); `undefined` = unbegrenzt. */
  remainingEUR?: number | undefined;
  /** Schätzung ohne Angabe des Modells (€). */
  defaultEstimateEUR?: number;
}

export interface SafetyResult {
  decisions: Record<string, Decision>;
  next: "question" | "proposal" | "executing";
  question?: TaskData["question"];
  proposal?: string[];
}

const modeEffect = (mode: PermissionMode, c: ActionCategory): Decision => {
  if (c === "read") return "auto";
  if (mode === "free") return "auto";
  // Ask und Plan (BSD-245): jede Änderung wird als Plan vorgeschlagen und erst nach Freigabe ausgeführt.
  if (mode === "ask" || mode === "plan") return "propose";
  // Ask before edits: Neues anlegen ist umkehrbar (Undo), Bestehendes ändern fragt; Kosten entscheidet das Budget.
  return c === "edit" ? "propose" : "auto";
};

/** Entscheidung je Aktion und der nächste Zustand des Auftrags. */
export function assess(plan: ValidPlan, ctx: SafetyContext): SafetyResult {
  const decisions: Record<string, Decision> = {};
  const reasons: string[] = [];
  const minConf = ctx.minConfidence ?? 0.5;
  let question: TaskData["question"] | undefined;
  for (const a of plan.actions) {
    if (a.type === "ask") {
      decisions[a.id] = "ask";
      question ??= { actionID: a.id, text: a.question, options: a.options };
      continue;
    }
    let d = modeEffect(ctx.mode, categoryOf(a));
    // Gründe dieser Aktion; die der anderen Aktionen stehen schon in `reasons` und bleiben unberührt
    const own: string[] = [];
    let modeReason = d === "propose" ? `${ctx.mode === "ask" ? "Ask mode" : ctx.mode === "plan" ? "Plan mode" : "Ask before edits"}: ${a.type.replace(/_/g, " ")}` : undefined;
    if (a.type === "plan_graph") {
      // nie ohne Freigabe; ein kaputter Graph (sollte das Schema schon abweisen) ist blockiert
      const errors = validatePlan(graphNodes(a.nodes));
      if (errors.length) {
        d = "deny";
        own.push(`plan “${a.title}” is not valid: ${errors[0]}`);
      } else {
        d = "propose";
        own.push(`Plan “${a.title}” starts ${a.nodes.length} agents after your OK`);
      }
    }
    if (a.type === "trash_project") {
      d = "propose";
      own.push("Deleting a project needs your OK");
    }
    if (d !== "deny" && (a.type === "spawn_agent" || a.type === "plan_graph")) {
      const est = estimateOf(a, ctx.defaultEstimateEUR);
      if (ctx.perTaskEUR !== undefined && est > ctx.perTaskEUR) {
        d = "propose";
        own.push(`≈ ${est.toFixed(2)} € is above the ${ctx.perTaskEUR.toFixed(2)} € limit per task`);
      }
      if (ctx.remainingEUR !== undefined && est > ctx.remainingEUR) {
        d = "propose";
        own.push(`only ${Math.max(0, ctx.remainingEUR).toFixed(2)} € left of this month's budget`);
      }
    }
    const rule = ctx.rules?.(a);
    if (rule) {
      if (rule.effect === "deny") {
        d = "deny";
        own.push(`blocked by ${rule.reason}`);
      } else if (rule.effect === "ask" && d !== "deny") {
        d = "propose";
        own.push(rule.reason);
      } else if (rule.effect === "allow" && d === "propose" && !ctx.fixedMode && !ALWAYS_ASKS.has(a.type) && !(a.type === "spawn_agent" && own.some((r) => r.includes("€")))) {
        // Erlaubt-Regel hebt die Modus-Frage auf, nie die Budgetgrenze
        d = "auto";
        modeReason = undefined;
      }
    }
    if (modeReason !== undefined) reasons.push(modeReason);
    reasons.push(...own);
    if (d !== "deny" && a.type !== "trash_project" && a.confidence < minConf && !question) {
      question = { actionID: a.id, text: `Not sure${a.reason ? ` (${a.reason})` : ""}. ${capitalize(describeAction(a))}?`, options: ["Yes, do it", "File as note"] };
    }
    decisions[a.id] = d;
  }
  if (question) return { decisions, next: "question", question };
  const runnable = plan.actions.filter((a) => decisions[a.id] !== "deny");
  if (runnable.length === 0) return { decisions, next: "proposal", proposal: reasons.length ? reasons : ["Every action is blocked by a rule"] };
  if (Object.values(decisions).some((d) => d === "propose" || d === "deny")) return { decisions, next: "proposal", proposal: [...new Set(reasons)] };
  return { decisions, next: "executing" };
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function describeAction(a: PlannedAction): string {
  switch (a.type) {
    case "answer": return "answer";
    case "create_page": return `create the page “${a.title}”`;
    case "create_task": return `add the task “${a.title}”`;
    case "file_to_project": return `file this into ${a.projectName ?? "the project"}`;
    case "spawn_agent": return `start an agent for “${a.title}”`;
    case "plan_graph": return `propose the plan “${a.title}” (${a.nodes.length} steps)`;
    case "schedule": return `schedule “${a.title}” (${a.when})`;
    case "update_project": return "change the project";
    case "trash_project": return "move the project to the Trash";
    case "ask": return a.question;
  }
}
