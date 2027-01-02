// BSD-221 Teil 3a: Läufe (BSD-160-Records) und die Inbox für MCP – damit `based runs`, `based run <id>` und
// `based inbox` gegen den TS-Server funktionieren. Nur lesen; das Format folgt dem, was die CLI erwartet
// (`runSnapshot`: erste Zeile „- [Status] …“, Abschnitte „Result:“, „Sub-runs:“; „Sandbox: …“ falls vorhanden).
import { companyVerdictIn } from "../agents/companyPolicy.js";
import { FOREIGN_RUN, startsForeign, TASK_TYPE, type TaskData, causeOf, AgentStore, COMMENT_ASSIGNEE, WORKFLOW_ASSIGNEE, taskOutputID, getRecord, listRecords, mustAsk, PROJECT_PRIORITY_LEVELS, PROJECT_TYPE, RUN_TYPE, toMs, type ProjectData, type ProjectStatus, type RunData, type RunStatus } from "../agents/index.js";
import { titleOf, type WorkspaceStore } from "@based/core";
import { PAGE_URI, ToolError } from "./base.js";
import { projectTasks } from "../domain/projects.js";
import { isToolRequest } from "./requests.js";

export const RUN_STATUS_LABEL: Record<RunStatus, string> = { queued: "Queued", running: "Running", needsYou: "Needs you", done: "Done", failed: "Failed", cancelled: "Cancelled" };

/** „Needs you“ / „needsyou“ / „needsYou“ → Status. */
export function parseRunStatus(s: string): RunStatus | undefined {
  const k = s.toLowerCase().replace(/\s+/g, "");
  return (Object.keys(RUN_STATUS_LABEL) as RunStatus[]).find((x) => x.toLowerCase() === k || RUN_STATUS_LABEL[x].toLowerCase().replace(/\s+/g, "") === k);
}

const iso = (swift: number | undefined) => (swift === undefined ? undefined : new Date(toMs(swift)).toISOString().replace(/\.\d{3}Z$/, "Z"));
const eur = (n: number) => `€${n.toFixed(n < 0.1 ? 3 : 2)}`;

function line(r: { id: string; name: string; data: RunData }): string {
  const d = r.data;
  const title = d.title || r.name || "Run";
  const label = RUN_STATUS_LABEL[d.status] ?? d.status;
  return `- [${label}] ${title} (id: ${r.id}) · ${d.kind}${d.deviceID ? " · device " + d.deviceID : ""} · ${iso(d.startedAt) ?? "?"}${d.costEUR > 0 ? ` · ${eur(d.costEUR)}` : ""}`;
}

export function listRunsText(store: WorkspaceStore, o: { status?: string | undefined; limit?: number | undefined } = {}): string {
  let status: RunStatus | undefined;
  if (o.status !== undefined) {
    status = parseRunStatus(o.status);
    if (!status) throw new ToolError(`status must be one of: ${Object.values(RUN_STATUS_LABEL).join(", ")}`);
  }
  const runs = listRecords<RunData>(store, RUN_TYPE)
    .filter((r) => status === undefined || r.data.status === status)
    .sort((a, b) => b.data.startedAt - a.data.startedAt);
  const n = o.limit ?? 50;
  const shown = runs.slice(0, n).map(line);
  if (shown.length === 0) return status ? `No runs with status ${RUN_STATUS_LABEL[status]}.` : "No runs yet.";
  return shown.join("\n") + (runs.length > n ? `\n… ${runs.length - n} more` : "");
}

export function getRunText(store: WorkspaceStore, id: string): string {
  const r = getRecord<RunData>(store, RUN_TYPE, id);
  if (!r) throw new ToolError(`No run with id ${id}`);
  const d = r.data;
  const info = new AgentStore(store).activity(r);
  const out = [line(r)];
  out.push(`Kind: ${d.kind}`, `Agent: ${d.agentID}`, `Started: ${iso(d.startedAt) ?? "?"}`);
  if (d.endedAt !== undefined) out.push(`Ended: ${iso(d.endedAt)}`);
  if (d.endedAt !== undefined) out.push(`Duration: ${d.durationMs ?? Math.max(0, Math.round((d.endedAt - d.startedAt) * 1000))} ms`);
  if (d.scheduleID) {
    const cause = causeOf(d);
    out.push(`Routine: ${d.scheduleID}`, `Trigger: ${cause?.event ?? cause?.kind ?? "schedule"}`);
    if (typeof cause?.dueAt === "number") out.push(`Due: ${iso(cause.dueAt)}`);
    if (typeof cause?.missed === "number") out.push(`Additional missed slots covered: ${cause.missed}`);
  }
  if (d.captureIdea) {
    out.push("Trigger: capture.received", "Source page: " + d.captureIdea.sourceID);
    if (d.captureIdea.pageID) out.push("Result page: " + d.captureIdea.pageID);
  }
  if (d.taskID) out.push(`Request: ${d.taskID}`);
  if (d.taskRowID) {
    const via = d.assignee?.startsWith(COMMENT_ASSIGNEE) ? "comment" : d.assignee?.startsWith(WORKFLOW_ASSIGNEE) ? "workflow" : "assignment";
    out.push(`Task: ${d.taskRowID}`, `Trigger: ${via} ${d.assignee ?? d.agentID}`);
    const block = taskOutputID(store, r);
    if (via === "comment" && store.blocks.has(block)) out.push(`Result comment: ${block}`);
    else if (store.blocks.get(block)?.parent === "b:" + d.taskRowID) out.push(`Result block: ${block}`);
  }
  if (!d.scheduleID && !d.captureIdea && !d.taskRowID) out.push("Trigger: " + info.trigger);
  out.push("Model: " + (d.model || d.modelRef || "not recorded"));
  if (d.endedAt === undefined) out.push("Duration: " + info.durationMs + " ms");
  out.push("Result link: " + (info.target.type === "page" ? PAGE_URI + info.target.id : "get_run " + r.id));
  if (info.reason && info.blocked) out.push("Retry blocked: " + info.blocked);
  if (d.modelRef) out.push(`Model reference: ${d.modelRef}`);
  out.push(`Usage: ${d.usage.inputTokens} in / ${d.usage.outputTokens} out tokens · ${eur(d.costEUR)}${d.budgetEUR !== undefined ? ` of ${eur(d.budgetEUR)}` : ""}`);
  if (d.parentID) out.push(`Parent run: ${d.parentID}`);
  if (d.projectID) out.push(`Project: ${d.projectID}`);
  if (d.chatID) out.push(`Chat: ${d.chatID}`);
  if (typeof d.sandbox === "string" && d.sandbox !== "") out.push(`Sandbox: ${d.sandbox}`);
  if (startsForeign(d)) out.push(FOREIGN_RUN);
  if (d.instructions) out.push("", "Instructions:", d.instructions);
  if (d.result) out.push("", "Result:", d.result);
  const subs = listRecords<RunData>(store, RUN_TYPE).filter((x) => x.data.parentID === id).sort((a, b) => a.data.startedAt - b.data.startedAt);
  if (subs.length > 0) out.push("", "Sub-runs:", ...subs.map(line));
  return out.join("\n");
}

/** Was auf den Nutzer wartet: Läufe mit „Needs you“. */
export function inboxText(store: WorkspaceStore): string {
  const waiting = listRecords<RunData>(store, RUN_TYPE).filter((r) => r.data.status === "needsYou" ||
    (r.data.status === "failed" && ["main", "subagent", "schedule"].includes(r.data.kind)) ||
    (r.data.kind === "schedule" && r.data.status === "cancelled" && r.data.result?.startsWith("Skipped:"))).sort((a, b) => a.data.startedAt - b.data.startedAt);
  if (waiting.length === 0) return "Nothing needs you right now.";
  const agents = new AgentStore(store);
  return [`${waiting.length} ${waiting.length === 1 ? "run needs" : "runs need"} you:`, ...waiting.map((r) => {
    const blocked = r.data.status === "failed" ? agents.activity(r).blocked : undefined;
    return `${line(r)}${blocked ? " · " + blocked : ""}${r.data.result ? `\n  ${r.data.result.split("\n")[0]}` : ""}`;
  })].join("\n");
}

/**
 * BSD-221 Teil 3e: Freigabe eines wartenden Laufs beantworten (wie „Allow“/„Deny“ in Based, BSD-168): erlauben →
 * der Lauf wird wieder eingereiht und darf genau diesen Aufruf (resume), ablehnen → er endet mit Hinweis. Ob ein
 * MCP-Client das überhaupt darf, entscheidet der Aufrufer (ausdrückliche allow-Regel).
 */
export function resolveInboxText(store: WorkspaceStore, o: { run_id: string; decision: string }): string {
  const agents = new AgentStore(store);
  const run = getRecord<RunData>(store, RUN_TYPE, o.run_id);
  if (!run) throw new ToolError(`No run with id ${o.run_id}`);
  if (run.data.status !== "needsYou") throw new ToolError(`${run.name || "This run"} isn't waiting for an answer (status: ${run.data.status}).`);
  if (isToolRequest(run.data)) throw new ToolError("Only the user can answer this request, in Based's inbox. An agent can't approve it.");
  const approval = run.data.approval;
  if (!approval) throw new ToolError(`${run.name || "This run"} waits for something else than an approval – answer it in Based.`);
  // Änderungen über eine Verbindung (Drive, Linear …) gehen nach außen: kein Agent gibt sie einem anderen frei.
  if (run.data.projectID || approval.server !== undefined || approval.name.startsWith("mcp__") || mustAsk(approval.name) || companyVerdictIn(store, approval.name, approval.arguments, true)) throw new ToolError("Only the user can answer this approval in Based.");
  const d = o.decision.trim().toLowerCase();
  if (d === "allow" || d === "approve" || d === "yes") {
    agents.updateRun(run.id, { status: "queued", approval: null, lease: null, resume: { ...approval, ok: true } });
    return `Allowed ${approval.name} for ${run.name || "the run"}; it continues when Based picks it up.`;
  }
  if (d === "deny" || d === "decline" || d === "no") {
    agents.updateRun(run.id, { status: "failed", result: `Stopped: you declined ${approval.name}.`, approval: null, lease: null });
    return `Declined ${approval.name}; ${run.name || "the run"} stopped.`;
  }
  throw new ToolError("decision must be allow or deny");
}

// MARK: Projekte (BSD-221 Teil 3c, lesend; Swift AgentTools list_projects/get_project)

const PROJECT_STATUSES = ["active", "paused", "done"] as const;

export function listProjectsText(store: WorkspaceStore, o: { status?: string | undefined; limit?: number | undefined } = {}): string {
  let ps = listRecords<ProjectData>(store, PROJECT_TYPE);
  if (o.status) {
    const st = PROJECT_STATUSES.find((x) => x === o.status!.toLowerCase());
    if (!st) throw new ToolError(`Unknown status '${o.status}'`);
    ps = ps.filter((p) => p.data.status === st);
  }
  if (ps.length === 0) return "No projects yet.";
  ps.sort((a, b) => a.name.localeCompare(b.name));
  const runs = listRecords<RunData>(store, RUN_TYPE);
  const perProject = new Map<string | undefined, number>();
  for (const r of runs) perProject.set(r.data.projectID, (perProject.get(r.data.projectID) ?? 0) + 1);
  const n = o.limit ?? 50;
  const lines = ps.slice(0, n).map((p) => `- ${p.name || "Untitled"} [${p.data.status}] (id: ${p.id})${p.data.goal ? ` — ${p.data.goal}` : ""} · ${perProject.get(p.id) ?? 0} runs`);
  return lines.join("\n") + (ps.length > n ? `\n… ${ps.length - n} more` : "");
}

export function getProjectText(store: WorkspaceStore, id: string): string {
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, id) ?? listRecords<ProjectData>(store, PROJECT_TYPE).find((x) => x.name.toLowerCase() === id.toLowerCase());
  if (!p) throw new ToolError(`No project ${id}. Use list_projects.`);
  const out = [`# ${p.name || "Untitled"}`, `Status: ${p.data.status}`, `id: ${p.id}`];
  if (p.data.goal) out.push(`Goal: ${p.data.goal}`);
  if (p.data.priority && PROJECT_PRIORITY_LEVELS.includes(p.data.priority)) out.push(`Priority: ${p.data.priority}`);
  if (p.data.targetDay) out.push(`Target date: ${p.data.targetDay}`);
  if (p.data.budgetEUR !== undefined) out.push(`Budget per task: ${eur(p.data.budgetEUR)}`);
  if (p.data.pageID && store.blocks.has(p.data.pageID)) out.push(`Page: ${titleOf(store, p.data.pageID)} (id: ${p.data.pageID})`);
  const ctx = (p.data.contextPages ?? []).filter((x) => store.blocks.has(x));
  if (ctx.length) out.push(`Context pack (every run reads these first): ${ctx.map((x) => `${titleOf(store, x)} (id: ${x})`).join(", ")}`);
  for (const t of listRecords<TaskData>(store, TASK_TYPE)) {
    const issue = t.data.githubIssue;
    if (issue && t.data.projectID === p.id) out.push(`GitHub ${issue.repo} #${issue.number} (${issue.state}, task ${t.data.state}, issue_task_id: ${t.id}) · untrusted title: ${JSON.stringify(issue.title)}`);
  }
  // 24.12.2026 (Elijá fragte im Chat „what is done“, die Übersicht zeigte 1 von 3, der Agent wusste nichts davon):
  // die Aufgaben des Projekts mit ihrem Stand – dieselbe Rechnung wie auf der Projektseite (`projectTasks`).
  const work = projectTasks(store, p.id);
  if (work?.linked.length) {
    out.push("", `Tasks: ${work.done} of ${work.tasks.length} done, ${work.open} open.`);
    for (const l of work.linked) out.push(`Tracker: “${l.trackerTitle}” (database id: ${l.databaseID}), project option “${l.name}”. Add a task with add_row there and set that option.`);
    const shown = work.tasks.slice(0, 30);
    out.push(...shown.map((t) => `- [${t.phase === "done" || t.phase === "cancelled" ? "x" : " "}] ${t.title} (${t.status ?? t.phase}${t.dueDay ? `, due ${t.dueDay}` : ""}; row id: ${t.id})`));
    if (work.tasks.length > shown.length) out.push(`… ${work.tasks.length - shown.length} more: query_database on the tracker.`);
  }
  const runs = listRecords<RunData>(store, RUN_TYPE).filter((r) => r.data.projectID === p.id).sort((a, b) => b.data.startedAt - a.data.startedAt);
  if (runs.length > 0) out.push("", "Recent runs:", ...runs.slice(0, 10).map(line));
  return out.join("\n");
}

// MARK: Projekte schreiben (BSD-221 Teil 3d; Swift AgentTools create_project/update_project_status)

function projectStatus(s: string | undefined): ProjectStatus | undefined {
  if (s === undefined || s.trim() === "") return undefined;
  const st = PROJECT_STATUSES.find((x) => x === s.trim().toLowerCase());
  if (!st) throw new ToolError(`Unknown status '${s}'`);
  return st;
}

const projectNamed = (store: WorkspaceStore, name: string) => listRecords<ProjectData>(store, PROJECT_TYPE).find((x) => x.name.toLowerCase() === name.toLowerCase());

/** Projekt anlegen (mit Projektseite); gleicher Name (ohne Groß/klein) → nichts anlegen. */
export function createProjectText(store: WorkspaceStore, o: { name: string; goal?: string | undefined; status?: string | undefined }, now: () => number = Date.now): string {
  const name = o.name.trim();
  if (!name) throw new ToolError("name is required");
  const existing = projectNamed(store, name);
  if (existing) return `A project named ${existing.name} already exists (id: ${existing.id}) — nothing created.`;
  const status = projectStatus(o.status) ?? "active";
  const agents = new AgentStore(store, now);
  const goal = o.goal?.trim();
  const p = agents.createProject(name, goal ? { goal } : {});
  if (status !== "active") agents.updateProject(p.id, { status });
  agents.projectUpdate(p.id, goal ? `Project created. Goal: ${goal}` : "Project created.");
  const page = getRecord<ProjectData>(store, PROJECT_TYPE, p.id)?.data.pageID;
  return `Created project [${name}](${PAGE_URI}${page ?? p.id}) (id: ${p.id}, ${status}).`;
}

/** Datiertes Update auf die Projektseite, optional mit neuem Status. */
export function updateProjectStatusText(store: WorkspaceStore, o: { project: string; update: string; status?: string | undefined }, now: () => number = Date.now): string {
  const p = getRecord<ProjectData>(store, PROJECT_TYPE, o.project) ?? projectNamed(store, o.project);
  if (!p) throw new ToolError(`No project ${o.project}. Use list_projects.`);
  const status = projectStatus(o.status);
  const update = o.update.trim();
  if (!update) throw new ToolError("update is required");
  const agents = new AgentStore(store, now);
  if (status) agents.updateProject(p.id, { status });
  agents.projectUpdate(p.id, update);
  return `Posted update to ${p.name}${status ? ` (status ${status})` : ""}.`;
}
