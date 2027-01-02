// BSD-196 / ADR 0013 Teil 2: der Plan als Daten. Ein günstiges Modell wählt nur Bausteine aus diesem festen Katalog
// (answer, create_page, create_task, file_to_project, spawn_agent, schedule, ask) – je mit Begründung (eine Zeile) und
// Sicherheit (0…1). Ein deterministischer Ausführer setzt den Plan um (executor.ts). Ungültige Ausgabe wird nie
// verworfen: einmal neu versuchen, dann als Notiz ablegen (runner.ts).
// Agenten-Graph (11.12.2026): `plan_graph` schlägt für größere Aufträge einen Graphen aus Schritten vor (Rolle,
// Abhängigkeiten, Wellen aus graph.ts); er läuft erst nach „Go ahead“ an der Karte (safety.ts).
import { z } from "zod";
import { AGENT_ROLES, computeWaves, validatePlan, type PlanNode } from "./graph.js";
import { planDependencies, reviewTitles } from "./planReview.js";

const base = {
  /** Idempotenz-ID der Aktion innerhalb des Auftrags („a1“ …); fehlt sie, vergibt `parsePlan` eine. */
  id: z.string().min(1).max(40).optional(),
  /** Eine Zeile, warum. */
  reason: z.string().max(300).default(""),
  /** Wie sicher das Modell ist (0…1). */
  confidence: z.number().min(0).max(1).default(0.8),
};

const text = (max: number) => z.string().trim().min(1).max(max);

/** Höchstens so viele Schritte schlägt der Planer in einem Graphen vor (der Record kennt mehr, die Karte bleibt klein). */
export const GRAPH_STEPS_MAX = 12;

/** Ein Schritt im Graphen: Kennung, Titel, Auftrag, Rolle, optional ein eigener Agent (Name) und Vorgänger. */
const graphStep = z.object({
  id: z.string().trim().min(1).max(40),
  title: text(200),
  instructions: z.string().trim().max(8000).optional(),
  role: z.enum(AGENT_ROLES).optional(),
  /** Name eines eigenen Agenten (AGENTS-Liste); leer = Hauptagent. */
  agent: z.string().trim().min(1).max(80).optional(),
  depends_on: z.array(z.string().trim().min(1).max(40)).max(GRAPH_STEPS_MAX).optional(),
  /** Woran der Schritt gemessen wird, je Eintrag ein Kriterium. */
  acceptance: z.array(text(300)).max(10).optional(),
  /** Unabhängige Prüfung der Schritte aus `depends_on` (planReview.ts). Der Mensch sieht sie vor dem Start auf der Karte. */
  review: z.boolean().optional(),
});

export type GraphStep = z.infer<typeof graphStep>;

/** Schritte eines Graphen als Knoten für graph.ts (`depends_on` → `dependsOn`, Agentname bleibt als `agent`). */
export function graphNodes(steps: readonly GraphStep[]): PlanNode[] {
  return steps.map((st) => ({
    id: st.id, title: st.title,
    ...(st.instructions ? { instructions: st.instructions } : {}), ...(st.role ? { role: st.role } : {}),
    ...(st.agent ? { agent: st.agent } : {}), ...(st.depends_on?.length ? { dependsOn: [...new Set(st.depends_on)] } : {}),
    ...(st.acceptance?.length ? { acceptance: [...new Set(st.acceptance)] } : {}), ...(st.review ? { review: true as const } : {}),
  }));
}

export const planAction = z.discriminatedUnion("type", [
  /** Antwort direkt auf der Karte (reine Frage). */
  z.object({ type: z.literal("answer"), ...base, text: text(8000) }),
  /** Neue Seite (Markdown), optional unter einer Seite oder in einem Projekt. */
  z.object({ type: z.literal("create_page"), ...base, title: text(200), markdown: z.string().max(20_000).optional(), parentID: z.string().optional(), projectID: z.string().optional() }),
  /** Aufgabe (To-do), optional mit Termin (YYYY-MM-DD) und Projekt. */
  z.object({ type: z.literal("create_task"), ...base, title: text(300), due: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "due must be YYYY-MM-DD").optional(), projectID: z.string().optional() }),
  /** Einsortieren: Update (Markdown) auf die Projektseite; ein neuer Name legt das Projekt an. */
  z.object({ type: z.literal("file_to_project"), ...base, projectID: z.string().optional(), projectName: z.string().trim().min(1).max(120).optional(), note: text(8000) })
    .refine((a) => a.projectID !== undefined || a.projectName !== undefined, { message: "file_to_project needs projectID or projectName" }),
  /** Unteragent mit Auftrag, Modell und geschätzten Kosten (€). */
  z.object({ type: z.literal("spawn_agent"), ...base, title: text(200), instructions: text(8000), model: z.string().optional(), estimateEUR: z.number().min(0).max(1000).optional(), projectID: z.string().optional() }),
  /** Termin/Erinnerung/wiederkehrender Lauf: `when` wie in schedule.ts („daily 07:30“, „2026-11-12 09:00“ …). */
  z.object({ type: z.literal("schedule"), ...base, title: text(200), when: text(100), prompt: z.string().max(4000).optional(), projectID: z.string().optional() }),
  /** Größerer Auftrag: Graph aus Schritten (parallel, wo unabhängig), läuft erst nach Freigabe an der Karte. */
  z.object({ type: z.literal("plan_graph"), ...base, title: text(200), goal: z.string().trim().max(2000).optional(), nodes: z.array(graphStep).min(2).max(GRAPH_STEPS_MAX), estimateEUR: z.number().min(0).max(1000).optional(), projectID: z.string().optional() })
    .superRefine((a, ctx) => { for (const message of validatePlan(graphNodes(a.nodes))) ctx.addIssue({ code: "custom", path: ["nodes"], message }); }),
  /** Bestehendes Projekt ändern (26.12.2026): Name, Stand oder Ziel. */
  z.object({ type: z.literal("update_project"), ...base, projectID: z.string().min(1), name: text(120).optional(), status: z.enum(["active", "paused", "done"]).optional(), goal: z.string().trim().max(2000).optional() })
    .refine((a) => a.name !== undefined || a.status !== undefined || a.goal !== undefined, { message: "update_project needs name, status or goal" }),
  /** Projekt in den Papierkorb (26.12.2026): läuft nie ohne den Knopf an der Karte. Heißt wie das Werkzeug, damit Regeln für beide gelten. */
  z.object({ type: z.literal("trash_project"), ...base, projectID: z.string().min(1) }),
  /** Rückfrage an der Karte mit 2–3 Knöpfen. */
  z.object({ type: z.literal("ask"), ...base, question: text(300), options: z.array(text(60)).min(2).max(3), multiple: z.boolean().optional() }),
]);

export const plan = z.object({
  actions: z.array(planAction).min(1).max(8),
  /** Ein Satz für die Karte („Creates a page in Publit“). */
  summary: z.string().max(300).optional(),
});

export type PlanAction = z.infer<typeof planAction>;
export type ActionType = PlanAction["type"];
export type Plan = z.infer<typeof plan>;
/** Aktion mit sicherer ID (nach `parsePlan`). */
export type PlannedAction = PlanAction & { id: string };
export interface ValidPlan extends Plan {
  actions: PlannedAction[];
}

export const ACTION_TYPES: readonly ActionType[] = ["answer", "create_page", "create_task", "file_to_project", "spawn_agent", "plan_graph", "schedule", "update_project", "trash_project", "ask"];

/** Kurzbeschreibung für das System-Prompt des Planers (eine Zeile je Baustein). */
export const ACTION_CATALOG = `- answer {text}: answer a pure question directly on the card.
- create_page {title, markdown?, parentID?, projectID?}: a new page.
- create_task {title, due? (YYYY-MM-DD), projectID?}: a to-do, optionally with a due date.
- file_to_project {projectID | projectName, note}: file the input into a project as an update (a new projectName creates the project).
- spawn_agent {title, instructions, model?, estimateEUR?, projectID?}: start a sub-agent for research or longer work.
- plan_graph {title, goal?, nodes: [{id, title, instructions?, role? (orchestrator|advisor|implementer|reviewer|researcher), agent? (name from AGENTS), depends_on? [ids], acceptance? [criteria], review?}], estimateEUR?, projectID?}: a bigger order as a graph of 2-12 steps; independent steps run in parallel, depends_on waits for results. review: true (only when the user asks for an independent check) makes a step judge the acceptance criteria of the steps it depends on; its agent must be from AGENTS and must not do any of those steps. Starts only after the user's OK.
- schedule {title, when, prompt?}: a reminder or recurring run. when: "YYYY-MM-DD HH:MM", "daily HH:MM", "weekdays HH:MM", "weekly mon HH:MM", "every 2h".
- update_project {projectID, name?, status? (active|paused|done), goal?}: rename a project, change its goal, or pause, finish or reopen it.
- trash_project {projectID}: delete a project (it moves to the Trash). Based shows the user one confirmation with a delete button and explains what happens, so never ask first.
- ask {question, options (2-3 short labels), multiple? (true only when several answers may be combined)}: ask back when unsure (which project? which date?).`;

/** Die Antwort war Text ohne Plan. */
export const NO_PLAN = "no JSON object found";

export type PlanParse = { ok: true; plan: ValidPlan } | { ok: false; error: string };

/** Erstes JSON-Objekt aus Modelltext: Codeblock ```json …``` oder vom ersten „{“ bis zur passenden „}“. */
export function extractJSON(raw: string): string | undefined {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const s = fence ? fence[1]! : raw;
  const start = s.indexOf("{");
  if (start < 0) return undefined;
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return undefined;
}

/** Zod-Fehler kurz und fürs Modell lesbar („actions.0.title: Required“). */
function describe(error: z.ZodError): string {
  return error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "plan"}: ${i.message}`).join("; ");
}

/**
 * Modellausgabe → gültiger Plan. Prüft das Schema, vergibt fehlende/doppelte IDs (a1, a2 …) und kennt optional die
 * gültigen Projekt-IDs (eine erfundene ID ist ein Fehler, damit der Ausführer nie ins Leere schreibt).
 */
export function parsePlan(raw: string, ctx: { projectIDs?: ReadonlySet<string>; inactiveIDs?: ReadonlySet<string> } = {}): PlanParse {
  const json = extractJSON(raw);
  if (!json) return { ok: false, error: NO_PLAN };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (e) {
    return { ok: false, error: "invalid JSON: " + (e instanceof Error ? e.message : String(e)) };
  }
  const r = plan.safeParse(value);
  if (!r.success) return { ok: false, error: describe(r.error) };
  const seen = new Set<string>();
  const actions = r.data.actions.map((a, i) => {
    let id = a.id && !seen.has(a.id) ? a.id : `a${i + 1}`;
    while (seen.has(id)) id += "_";
    seen.add(id);
    return { ...a, id } as PlannedAction;
  });
  if (ctx.projectIDs) {
    for (const a of actions) {
      const pid = "projectID" in a ? a.projectID : undefined;
      const existing = (a.type === "update_project" || a.type === "trash_project") && ctx.inactiveIDs?.has(pid!);
      if (pid !== undefined && !ctx.projectIDs.has(pid) && !existing) return { ok: false, error: `unknown projectID ${pid} (use one from the list or projectName)` };
    }
  }
  const out: ValidPlan = { actions };
  if (r.data.summary) out.summary = r.data.summary;
  return { ok: true, plan: out };
}

/** Eine Zeile je Aktion für Karte und Protokoll. */
export function actionLabel(a: PlanAction, projectName?: (id: string) => string | undefined): string {
  const proj = (id?: string) => (id ? projectName?.(id) ?? "project" : undefined);
  switch (a.type) {
    case "answer": return "Answer";
    case "create_page": return `Page “${a.title}”` + (a.projectID ? ` in ${proj(a.projectID)}` : "");
    case "create_task": return `Task “${a.title}”` + (a.due ? ` · due ${a.due.slice(0, 10)}` : "");
    case "file_to_project": return `Update in ${a.projectName ?? proj(a.projectID)}`;
    case "spawn_agent": return `Start agent “${a.title}”` + (a.model ? ` · ${a.model}` : "") + (a.estimateEUR !== undefined ? ` · up to ${a.estimateEUR.toFixed(2)} €` : "");
    case "plan_graph": {
      const waves = graphWaves(a).length;
      return `Plan “${a.title}” · ${a.nodes.length} steps in ${waves} ${waves === 1 ? "wave" : "waves"}` + (a.estimateEUR !== undefined ? ` · up to ${a.estimateEUR.toFixed(2)} €` : "");
    }
    case "schedule": return `Schedule “${a.title}” · ${a.when}`;
    case "update_project": {
      const name = `“${proj(a.projectID)}”`;
      const state = a.status === "paused" ? "Pause" : a.status === "done" ? "Finish" : "Reopen";
      if (a.name !== undefined && a.status === undefined && a.goal === undefined) return `Rename ${name} to “${a.name}”`;
      if (a.status !== undefined && a.name === undefined && a.goal === undefined) return `${state} ${name}`;
      return `Change ${name}: ${[a.name !== undefined ? "name" : "", a.status !== undefined ? "status" : "", a.goal !== undefined ? "goal" : ""].filter(Boolean).join(", ")}`;
    }
    case "trash_project": return `Delete the project “${proj(a.projectID)}”?`;
    case "ask": return a.question;
  }
}

export type TrashProjectAction = Extract<PlannedAction, { type: "trash_project" }>;

/** Projekte, die dieser Plan löscht. */
export const trashedByPlan = (p: Pick<ValidPlan, "actions"> | undefined): TrashProjectAction[] =>
  (p?.actions ?? []).filter((a): a is TrashProjectAction => a.type === "trash_project");

/** Der Plan ist nur diese eine Frage: Karte und Knöpfe heißen dann „Delete project“ und „Keep project“. */
export const isTrashPlan = (p: Pick<ValidPlan, "actions"> | undefined): boolean => p?.actions.length === 1 && trashedByPlan(p).length === 1;

export type PlanGraphAction = Extract<PlanAction, { type: "plan_graph" }>;

export interface GraphStepView {
  id: string;
  title: string;
  role?: string;
  agent?: string;
  /** Titel der Vorgänger (für die Karte). */
  after: string[];
  /** Unabhängige Prüfung: diese Kriterien beurteilt der Agent, bevor es weitergeht. Fehlt bei gewöhnlichen Schritten. */
  review?: string[];
}

/** Schritte eines `plan_graph` nach Wellen (computeWaves), für Karte und Protokoll. */
export function graphWaves(a: PlanGraphAction): { wave: number; steps: GraphStepView[] }[] {
  const nodes = graphNodes(a.nodes);
  const waves = computeWaves(nodes);
  const titles = new Map(nodes.map((n) => [n.id, n.title]));
  const cols = new Map<number, GraphStepView[]>();
  for (const n of nodes) {
    const w = waves.get(n.id) ?? 1;
    const step: GraphStepView = { id: n.id, title: n.title, after: planDependencies(n).map((d) => titles.get(d) ?? d) };
    if (n.role) step.role = n.role;
    if (typeof n.agent === "string") step.agent = n.agent;
    if (n.review) step.review = reviewTitles(nodes, n).map((c) => c.title);
    cols.set(w, [...(cols.get(w) ?? []), step]);
  }
  return [...cols.entries()].sort((x, y) => x[0] - y[0]).map(([wave, steps]) => ({ wave, steps }));
}
