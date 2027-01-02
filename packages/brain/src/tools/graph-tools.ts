// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten-Graph als Werkzeuge (11.12.2026): Baseds eigene Agenten und Agenten von außen (Claude Code, Codex über
// MCP) bauen einen Plan aus Schritten mit Abhängigkeiten (`create_plan`), starten ihn (`start_plan`) und folgen ihm
// (`read_plan`, `list_plans`). Einzelne Läufe im Graphen legt `create_run` an. Ein Agent von außen trägt sich damit
// selbst ein (`external: true`): Based führt diesen Lauf nie aus, der Agent meldet Stand, Ergebnis und Kosten mit
// `update_run`. Die Rechnung (Wellen, Bereitschaft, Fortschritt) steht in agents/graph.ts.
import { briefText, said } from "../agents/brief.js";
import { AgentStore } from "../agents/store.js";
import { computeWaves, dependencyState, PLAN_TEMPLATES, planProgress, runsByID, type AgentPlanData, type AgentPlanStatus, type PlanNode } from "../agents/graph.js";
import { planDependencies, reviewDecision } from "../agents/planReview.js";
import { reviewStartProblem } from "../agents/planReviewStore.js";
import { getRecord, MAIN_AGENT_ID, PROJECT_TYPE, RUN_TYPE, type ProjectData, type Rec, type RunData, type RunStatus } from "../agents/records.js";
import { isRunFinished } from "../agents/basics.js";
import { assignmentTitle, runActorName } from "../agents/squads.js";
import { startTaskRow, taskClosed, taskRowBrief, taskRowDatabase } from "../agents/taskRows.js";
import { taskGrant } from "../agents/writeScope.js";
import { bool, needStr, obj, optStr, str, ToolError, type Args, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";
import { RUN_STATUS_LABEL } from "./runs.js";
import { agentByRef, toolGuard } from "./team-tools.js";

const TEXT = (description: string, max = 8000) => ({ type: "string", minLength: 1, maxLength: max, description }) as const;
const strList = (description: string, max = 60) => ({ type: "array", items: { type: "string" }, maxItems: max, description }) as const;
const WAVE = { type: "integer", minimum: 1, maximum: 100, description: "Wished wave (from 1); moved later if a dependency is in a later wave" } as const;
const ROLE = str("orchestrator, advisor, implementer, reviewer or researcher");

const NODE = obj({
  id: TEXT("Step id inside the plan, e.g. “model” or “pr-1”", 80),
  title: TEXT("Short title", 200),
  instructions: TEXT("What the step should do, with everything the agent needs to know"),
  role: ROLE,
  agent: str("Agent name or id that does the step (default: main agent)"),
  depends_on: strList("Step ids of this plan that must be done first"),
  wave: WAVE,
  packages: strList("Packages the step touches"),
  files: strList("Files the step touches"),
  acceptance: strList("How to tell the step is done (tests, checks)"),
  review: bool("Independent check at the end of the plan: this agent did none of the steps in depends_on and judges each of their acceptance criteria. Later steps wait until every criterion is met."),
}, ["id", "title"]);

const UPDATE_STATUSES = ["running", "needsYou", "done", "failed"] as const;
const PLAN_STATUS_LABEL: Record<AgentPlanStatus, string> = { draft: "Draft", running: "Running", needsYou: "Needs you", done: "Done", failed: "Failed", cancelled: "Cancelled" };

const eur = (n: number) => `€${n.toFixed(n > 0 && n < 0.1 ? 3 : 2)}`;
const list = (a: Args, k: string): string[] => (Array.isArray(a[k]) ? (a[k] as unknown[]).filter((x): x is string => typeof x === "string") : []);
const optNumber = (a: Args, k: string): number | undefined => (typeof a[k] === "number" ? (a[k] as number) : undefined);

export function graphTools(ctx: ToolCtx): ToolDef[] {
  const { store } = ctx;
  const planByRef = (s: AgentStore, ref: string) => {
    const k = ref.trim();
    const p = s.plan(k) ?? s.plans().find((x) => x.name.toLowerCase() === k.toLowerCase());
    if (!p) throw new ToolError(`No plan with id ${ref}. Use list_plans.`);
    return p;
  };
  const runOrFail = (id: string, what = "run") => {
    const r = getRecord<RunData>(store, RUN_TYPE, id.trim());
    if (!r) throw new ToolError(`No ${what} with id ${id}. Use list_runs.`);
    return r;
  };

  /** Wellen eines Plans als kurzer Text: „Wave 1: model (Datenmodell)“. */
  const wavesText = (nodes: readonly PlanNode[]) => {
    const waves = computeWaves(nodes);
    const by = new Map<number, PlanNode[]>();
    for (const n of nodes) by.set(waves.get(n.id) ?? 1, [...(by.get(waves.get(n.id) ?? 1) ?? []), n]);
    return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([w, ns]) => `Wave ${w}: ${ns.map((n) => `${n.id} (${n.title})`).join(", ")}`).join("\n");
  };

  const planText = (s: AgentStore, p: Rec<AgentPlanData>) => {
    const runs = s.runs();
    const byID = runsByID(runs);
    const pr = planProgress(p.data, runs);
    const out = [`# ${p.name || "Untitled plan"}`, `id: ${p.id}`, `Status: ${PLAN_STATUS_LABEL[pr.status]} · ${pr.done}/${pr.total} done · ${eur(pr.costEUR)}${p.data.budgetEUR !== undefined ? ` of ${eur(p.data.budgetEUR)}` : ""}`];
    if (p.data.goal) out.push(`Goal: ${p.data.goal}`);
    if (p.data.projectID) out.push(`Project: ${p.data.projectID}`);
    if (pr.needsYou.length) out.push(`Waiting for the user: ${pr.needsYou.join(", ")}`);
    if (pr.budgetStop) out.push("Budget used up: the waiting steps start once the budget is raised (update_plan budget_eur).");
    if (p.data.status === "draft") out.push("Not started yet: start it with start_plan.");
    const waves = computeWaves(p.data.nodes);
    const nodeByID = new Map(p.data.nodes.map((n) => [n.id, n]));
    for (const w of [...new Set(waves.values())].sort((a, b) => a - b)) {
      out.push("", `## Wave ${w}`);
      for (const n of p.data.nodes.filter((x) => (waves.get(x.id) ?? 1) === w)) {
        const r = n.runID ? byID.get(n.runID) : undefined;
        const status = r ? RUN_STATUS_LABEL[r.data.status] ?? r.data.status : p.data.status === "draft" ? "Planned" : "No run";
        const role = r && typeof r.data.role === "string" ? r.data.role : n.role;
        const agent = s.agentName(r?.data.agentID ?? n.agentID ?? MAIN_AGENT_ID);
        const deps = planDependencies(n).map((d) => nodeByID.get(d)?.id ?? d);
        const state = r && r.data.status === "queued" && deps.length ? ` (${dependencyState(r.data, byID)})` : "";
        const bits = [`- [${status}] ${n.title} (step: ${n.id}${r ? `, run: ${r.id}` : ""})`, role, agent, ...(r && r.data.costEUR > 0 ? [eur(r.data.costEUR)] : []), ...(deps.length ? [`after: ${deps.join(", ")}${state}`] : [])];
        out.push(bits.filter(Boolean).join(" · "));
        if (r?.data.review && r.data.status === "done") out.push(`  Review: ${reviewDecision(r, byID).reason}`);
        const result = r?.data.result?.trim();
        if (result) out.push(`  Result: ${result.split("\n").slice(0, 3).join(" ").slice(0, 300)}`);
      }
    }
    return out.join("\n");
  };

  return [
    {
      group: "team", write: true,
      spec: {
        name: "create_plan",
        description: `Plan a larger piece of work as steps with dependencies (an agent graph). Steps without open dependencies run in parallel, wave by wave. The plan starts as a draft; start it with start_plan, follow it with read_plan. Instead of nodes you can pass a template and a goal: ${PLAN_TEMPLATES.map((t) => `${t.id} (${t.description})`).join("; ")}. With budget_eur, steps run on the low model from 80 % and stop at 100 %.`,
        inputSchema: obj({
          name: TEXT("Name of the plan", 200),
          goal: TEXT("What the whole plan should achieve", 2000),
          project_id: str("Project id the work belongs to"),
          budget_eur: { type: "number", minimum: 0, description: "Cost limit for all runs of the plan (€)" },
          nodes: { type: "array", items: NODE, maxItems: 60, description: "The steps" },
          template: { type: "string", enum: PLAN_TEMPLATES.map((t) => t.id), description: "Built-in template instead of nodes (needs goal)" },
        }, ["name"]),
      },
      run: (a) => toolGuard(() => {
        const s = new AgentStore(store);
        const nodes: PlanNode[] = (Array.isArray(a.nodes) ? (a.nodes as Args[]) : []).map((n) => {
          const agent = optStr(n, "agent");
          const who = agent?.trim() ? agentByRef(s, agent) : undefined;
          const out: PlanNode = { id: needStr(n, "id"), title: needStr(n, "title") };
          const instructions = optStr(n, "instructions"), role = optStr(n, "role"), wave = optNumber(n, "wave");
          if (instructions) out.instructions = instructions;
          if (role) out.role = role;
          if (who && who.id !== MAIN_AGENT_ID) out.agentID = who.id;
          if (wave !== undefined) out.wave = wave;
          for (const [k, key] of [["depends_on", "dependsOn"], ["packages", "packages"], ["files", "files"], ["acceptance", "acceptance"]] as const) {
            const l = list(n, k);
            if (l.length) out[key] = l;
          }
          return n.review === true ? { ...out, review: true } : out;
        });
        const goal = optStr(a, "goal"), projectID = optStr(a, "project_id"), budget = optNumber(a, "budget_eur");
        const template = optStr(a, "template");
        const rest = { name: needStr(a, "name"), ...(projectID ? { projectID } : {}), ...(budget !== undefined ? { budgetEUR: budget } : {}) };
        if (template && nodes.length) throw new ToolError("Pass either nodes or template.");
        if (template && !goal) throw new ToolError("A template needs a goal.");
        // Ein Mensch darf einen unfertigen Entwurf speichern. Ein Agent erfährt sofort, dass der Plan so nie startet.
        const lead = projectID ? getRecord<ProjectData>(store, PROJECT_TYPE, projectID)?.data.lead?.agentID : undefined;
        const dependent = reviewStartProblem(nodes, new Set([MAIN_AGENT_ID, ...s.agents().map((agent) => agent.id)]), lead);
        if (dependent) throw new ToolError(dependent);
        const p = template ? s.createPlanFromTemplate(template, { ...rest, goal: goal! }) : s.createPlan({ ...rest, nodes, ...(goal ? { goal } : {}) });
        return `Created the plan ${p.name} as a draft (id: ${p.id}), ${p.data.nodes.length} steps:\n${wavesText(p.data.nodes)}\nStart it with start_plan.`;
      }),
    },
    {
      group: "team", write: true,
      spec: {
        name: "update_plan",
        description: "Change a plan's name, goal or budget (€; 0 clears). Raising the budget lets steps that stopped at the limit go on.",
        inputSchema: obj({ id: str("Plan id or name"), name: TEXT("New name", 200), goal: TEXT("New goal", 2000), budget_eur: { type: "number", minimum: 0 } }, ["id"]),
      },
      run: (a) => toolGuard(() => {
        const s = new AgentStore(store);
        const p = planByRef(s, needStr(a, "id"));
        const name = optStr(a, "name"), goal = optStr(a, "goal"), budget = optNumber(a, "budget_eur");
        if (name === undefined && goal === undefined && budget === undefined) throw new ToolError("Nothing to change.");
        const u = s.updatePlan(p.id, { ...(name !== undefined ? { name } : {}), ...(goal !== undefined ? { goal } : {}), ...(budget !== undefined ? { budgetEUR: budget } : {}) });
        return `Updated the plan ${u.name}${u.data.budgetEUR !== undefined ? ` (budget ${eur(u.data.budgetEUR)})` : ""}.`;
      }),
    },
    {
      group: "team", write: true,
      spec: {
        name: "start_plan",
        description: "Start a draft plan: every step becomes a queued run. Based runs each one as soon as the steps it depends on are done.",
        inputSchema: obj({ id: str("Plan id") }, ["id"]),
      },
      run: (a) => toolGuard(() => {
        const s = new AgentStore(store);
        const p = planByRef(s, needStr(a, "id"));
        if (p.data.status === "started") return `The plan ${p.name} already started. Follow it with read_plan.`;
        const started = s.startPlan(p.id);
        return `Started the plan ${started.name} (id: ${started.id}): ${started.data.nodes.length} runs queued.\n${wavesText(started.data.nodes)}`;
      }),
    },
    {
      group: "team", write: false,
      spec: {
        name: "read_plan",
        description: "One plan: status, cost and, wave by wave, each step with its run status, role, agent, cost, dependencies (ready, waiting, blocked) and result.",
        inputSchema: obj({ id: str("Plan id or name") }, ["id"]),
      },
      run: (a) => {
        const s = new AgentStore(store);
        return planText(s, planByRef(s, needStr(a, "id")));
      },
    },
    {
      group: "team", write: false,
      spec: { name: "list_plans", description: "Plans (agent graphs), newest first, with status, progress and cost.", inputSchema: obj({}) },
      run: () => {
        const s = new AgentStore(store);
        const runs = s.runs();
        const plans = s.plans().sort((a, b) => b.data.createdAt - a.data.createdAt);
        if (plans.length === 0) return "No plans yet. Create one with create_plan.";
        return plans.map((p) => {
          const pr = planProgress(p.data, runs);
          return `- ${p.name || "Untitled plan"} [${PLAN_STATUS_LABEL[pr.status]}] (id: ${p.id}) · ${pr.done}/${pr.total} done · ${eur(pr.costEUR)}${p.data.goal ? ` — ${p.data.goal.split("\n")[0]!.slice(0, 120)}` : ""}`;
        }).join("\n");
      },
    },
    {
      group: "team", write: true,
      spec: {
        name: "cancel_plan",
        description: "Cancel a plan: its queued, running and waiting runs are cancelled; finished ones stay.",
        inputSchema: obj({ id: str("Plan id") }, ["id"]),
      },
      run: (a) => toolGuard(() => {
        const s = new AgentStore(store);
        const p = planByRef(s, needStr(a, "id"));
        if (p.data.status === "cancelled") return `The plan ${p.name} was already cancelled.`;
        s.cancelPlan(p.id);
        return `Cancelled the plan ${p.name}.`;
      }),
    },
    {
      group: "team", write: true,
      spec: {
        name: "create_run",
        description: "Add one run to the agent graph. Without external, Based queues it and runs it once the runs in depends_on are done. An agent outside Based (Claude Code, Codex …) registers its own work with external: true: the run shows as running in Based, Based never runs it, and the agent reports progress with update_run. With taskID it takes that task: the task moves to In progress, the answer contains the task's text, and the result is filed on the task.",
        inputSchema: obj({
          title: TEXT("Short title", 200),
          instructions: TEXT("What should be done, with everything the agent needs to know"),
          agent: str("Based agent name or id that does it (default: main agent); not used with external"),
          role: ROLE,
          depends_on: strList("Run ids that must be done first"),
          wave: WAVE,
          project_id: str("Project id the work belongs to"),
          parent_run: str("Run id this one belongs to"),
          external: bool("true: you do this work yourself, outside Based; Based only tracks it"),
          agent_name: TEXT("With external: what you are called, e.g. “Claude Code”", 60),
          taskID: str("With external: id of the task (tracker row) you take on, from task_list or its based://page link"),
        }, ["title"]),
      },
      run: (a) => toolGuard(() => {
        const s = new AgentStore(store);
        const title = needStr(a, "title").trim();
        const instructions = optStr(a, "instructions")?.trim();
        const role = optStr(a, "role")?.trim().toLowerCase();
        const wave = optNumber(a, "wave");
        const projectID = optStr(a, "project_id")?.trim();
        const parentID = optStr(a, "parent_run")?.trim();
        const deps = [...new Set(list(a, "depends_on").map((d) => d.trim()).filter(Boolean))];
        for (const d of deps) runOrFail(d, "run in depends_on");
        if (parentID) runOrFail(parentID, "parent run");
        const agent = optStr(a, "agent");
        const self = optStr(a, "agent_name")?.replace(/\s+/g, " ").trim(), taskID = optStr(a, "taskID")?.trim();
        if (a.external !== true && (self || taskID)) throw new ToolError("agent_name and taskID are for work you do yourself: add external: true. To give a task to a Based agent, use task_assign.");
        if (a.external === true) {
          if (agent?.trim()) throw new ToolError("agent is for Based's agents; leave it out with external (you do the work yourself).");
          if (projectID && !s.projects().some((p) => p.id === projectID)) throw new ToolError(`No project with id ${projectID}. Use list_projects.`);
          const row = taskID ? store.blocks.get(taskID.replace(/^based:\/\/page\//, "")) : undefined;
          const db = taskRowDatabase(store, row);
          if (taskID && (!row || !db)) throw new ToolError(`No task with id ${taskID}. Use task_list.`);
          if (row && db && taskClosed(row, db)) throw new ToolError("This task is already closed. Ask the user whether to reopen it (task_reopen).");
          const others = row ? s.runs().filter((r) => r.data.taskRowID === row.id && !isRunFinished(r.data.status)) : [];
          const run = s.createRun({
            kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, title: assignmentTitle(title), external: true,
            ...(instructions ? { instructions: said(instructions) } : {}), ...(deps.length ? { dependsOn: deps } : {}), ...(wave !== undefined ? { wave } : {}),
            ...(role ? { role } : {}), ...(projectID ? { projectID } : {}), ...(parentID ? { parentID } : {}),
            ...(self ? { externalAgent: self } : {}), ...(row ? { taskRowID: row.id } : {}),
          });
          const files = !!db && !!taskGrant(store, MAIN_AGENT_ID, db);
          const brief = row && db ? briefText(taskRowBrief(store, row, db)) : "";
          if (row && db) startTaskRow(store, row, db, runActorName(run.data, (id) => s.agentName(id)));
          return `Registered your run (run id: ${run.id}). It shows as running in Based; report progress, result and cost with update_run, and set status done or failed when you finish.${files ? " The result is added to the task." : row ? " Based doesn't write to this database itself, so add the result to the task with your own tools if the user wants it there." : ""}`
            + (others.length ? `\nAlso open on this task: ${others.map((r) => `${runActorName(r.data, (id) => s.agentName(id))}, ${RUN_STATUS_LABEL[r.data.status] ?? r.data.status} (run id: ${r.id})`).join("; ")}. Tell the user before you do the same work twice.` : "")
            + (brief ? `\n\nThe task:\n${brief}` : "");
        }
        const who = agent?.trim() ? agentByRef(s, agent) : { id: MAIN_AGENT_ID, name: "Main agent" };
        const run = s.assign({ agentID: who.id }, said(instructions || title), {
          title, ...(deps.length ? { dependsOn: deps } : {}), ...(wave !== undefined ? { wave } : {}), ...(role ? { role } : {}),
          ...(projectID ? { projectID } : {}), ...(parentID ? { parentID } : {}),
        });
        return `Queued for ${who.name} (run id: ${run.id})${deps.length ? "; it starts once the runs it depends on are done" : ""}. Follow it with get_run.`;
      }),
    },
    {
      // Kein „write“: ändert nur den eigenen externen Lauf (Stand, Ergebnis, Kosten), keinen Inhalt des Nutzers –
      // sonst hinge jede Statusmeldung eines Agenten von außen an einer Freigabe.
      group: "team", write: false,
      spec: {
        name: "update_run",
        description: "For an agent outside Based: report on the run you registered with create_run (external: true) – status, result and usage. Runs that Based executes can't be changed here.",
        inputSchema: obj({
          id: str("Run id from create_run"),
          status: { type: "string", enum: [...UPDATE_STATUSES], description: "running, needsYou (waits for the user), done or failed" },
          result: TEXT("What came out (replaces the earlier result)", 20000),
          add_cost_usd: { type: "number", minimum: 0, description: "Cost to add since the last report (USD)" },
          input_tokens: { type: "integer", minimum: 0, description: "Input tokens to add" },
          output_tokens: { type: "integer", minimum: 0, description: "Output tokens to add" },
        }, ["id"]),
      },
      run: (a) => toolGuard(() => {
        const s = new AgentStore(store);
        const r = runOrFail(needStr(a, "id"));
        if (r.data.external !== true || r.data.captureIdea) throw new ToolError(`${r.data.title || r.name || "This run"} is run by Based, not by you; only runs registered with create_run (external: true) can be updated.`);
        if (r.data.status === "cancelled") throw new ToolError(`${r.data.title || r.name || "This run"} was cancelled in Based. Stop working on it.`);
        const status = optStr(a, "status") as RunStatus | undefined;
        const result = optStr(a, "result");
        const cost = optNumber(a, "add_cost_usd") ?? 0, inTok = optNumber(a, "input_tokens") ?? 0, outTok = optNumber(a, "output_tokens") ?? 0;
        const usage = cost > 0 || inTok > 0 || outTok > 0;
        if (!status && result === undefined && !usage) throw new ToolError("Nothing to update: pass status, result or usage.");
        const next = s.updateRun(r.id, { ...(status ? { status } : {}), ...(result !== undefined ? { result } : {}), ...(usage ? { addUsage: { inputTokens: inTok, outputTokens: outTok, costUSD: cost } } : {}) })!;
        return `Updated ${next.data.title || next.name}: ${RUN_STATUS_LABEL[next.data.status] ?? next.data.status} · ${eur(next.data.costEUR ?? 0)}.`;
      }),
    },
    {
      group: "team", write: true,
      spec: {
        name: "stop_run",
        description: "Stop a queued, running or waiting run. What it already changed stays. Only when the user asks for it or the run is one you started. A whole plan: cancel_plan.",
        inputSchema: obj({ id: str("Run id from list_runs") }, ["id"]),
      },
      run: (a) => toolGuard(() => {
        const s = new AgentStore(store);
        const r = runOrFail(needStr(a, "id"));
        const name = `“${r.data.title || r.name || "Untitled run"}”`;
        if (isRunFinished(r.data.status)) return `${name} is not running any more: ${RUN_STATUS_LABEL[r.data.status] ?? r.data.status}.`;
        // Eine offene Freigabe, ein Chat und der Lauf des Hauptagenten hängen an etwas, das nur der Mensch dort beendet.
        if (r.data.kind === "request") throw new ToolError(`${name} is a request to the user. Only the user can answer it, in Based's inbox.`);
        if (r.data.kind === "chat" || r.data.kind === "main") throw new ToolError(`${name} belongs to a chat or a request to the main agent. The user stops it there.`);
        s.updateRun(r.id, { requireOpen: true, status: "cancelled", lease: null, approval: null });
        return `Stopped ${name}. What it already changed stays.`;
      }),
    },
    {
      group: "team", write: true,
      spec: {
        name: "retry_run",
        description: "Start a failed or stopped run again with the same instructions. Refused when it may already have changed something. Only when the user asks for it or the run is one you started; to change the task, use assign_task.",
        inputSchema: obj({ id: str("Run id from list_runs") }, ["id"]),
      },
      run: (a) => toolGuard(() => {
        const s = new AgentStore(store);
        const r = runOrFail(needStr(a, "id"));
        const name = `“${r.data.title || r.name || "Untitled run"}”`;
        // Eine erneute Prüfung bezahlt ein Mensch bewusst (ADR 0020), nie ein Agent von sich aus.
        if (r.data.review) throw new ToolError(`${name} is an independent review. Only the user can start it again, in the plan.`);
        if (!["failed", "cancelled"].includes(r.data.status)) throw new ToolError(`${name} did not fail and was not stopped: ${RUN_STATUS_LABEL[r.data.status] ?? r.data.status}.`);
        s.restartRun(r.id);
        return `Started ${name} again. Follow it with get_run.`;
      }),
    },
  ];
}
