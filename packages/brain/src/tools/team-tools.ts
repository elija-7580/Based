// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Squads (Elija 11.12.2026): Werkzeuge rund um eigene Agenten und Squads. `list_team` zeigt, wen es gibt;
// `assign_task` gibt einem Agenten oder Squad eine Aufgabe (wie „Assign task“ im Bereich Team); `delegate_task` ist
// dasselbe für die Leitung eines Squads während ihres Laufs – die Weitergabe hängt mit `parent_run` an ihrem Lauf.
// Jede Aufgabe wird ein wartender Lauf; ausgeführt wird er von Based (App oder Server mit Modellzugang).
import { said } from "../agents/brief.js";
import { findAgent, squadMembers } from "../agents/squads.js";
import { AgentStore } from "../agents/store.js";
import { inConversation, isSquadPartOf, START_BACKGROUND_TASK } from "../agents/conversation.js";
import type { JSONValue, WorkspaceStore } from "@based/core";
import { getRecord, MAIN_AGENT_ID, RUN_TYPE, type RunData } from "../agents/records.js";
import { needStr, obj, optStr, str, ToolError, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";

const TASK = { type: "string", minLength: 1, maxLength: 8000, description: "What should be done, with everything the agent needs to know" } as const;

/** Agent nach Name oder ID („main“ = Hauptagent); unbekannt → ToolError mit der Liste. Auch für graph-tools.ts. */
export function agentByRef(s: AgentStore, ref: string): { id: string; name: string } {
  if (/^main( agent)?$/i.test(ref.trim()) || ref.trim() === MAIN_AGENT_ID) return { id: MAIN_AGENT_ID, name: "Main agent" };
  const agents = s.agents(), a = findAgent(agents, ref);
  if (a && a.id !== ref.trim() && agents.some(other => other.id !== a.id && other.name.toLowerCase() === ref.trim().toLowerCase()))
    throw new ToolError("Several agents have this name. Choose one by ID from list_team.");
  if (!a) throw new ToolError(`No agent named “${ref}”. Agents: ${["Main agent", ...s.agents().map((x) => x.name)].join(", ")}`);
  return { id: a.id, name: a.name };
}

function squadByRef(s: AgentStore, ref: string) {
  const k = ref.trim();
  const squads = s.squads(), q = squads.find((x) => x.id === k) ?? squads.find((x) => x.name.toLowerCase() === k.toLowerCase());
  if (q && q.id !== k && squads.some(other => other.id !== q.id && other.name.toLowerCase() === k.toLowerCase()))
    throw new ToolError("Several squads have this name. Choose one by ID from list_team.");
  if (!q) throw new ToolError(`No squad named “${ref}”. Squads: ${s.squads().map((x) => x.name).join(", ") || "none"}`);
  return q;
}

/** `start_background_task` für die Nachricht `turnID` (conversation.ts). */
export function startBackgroundTask(store: WorkspaceStore, turnID: string, a: Record<string, JSONValue>): string {
  return toolGuard(() => {
    const s = new AgentStore(store);
    const agent = optStr(a, "agent"), squad = optStr(a, "squad");
    if (agent !== undefined && squad !== undefined) throw new ToolError("Pass either agent or squad.");
    const projectID = optStr(a, "project_id");
    const recipient = projectID ? s.projectRecipient(projectID) : undefined;
    const auto = agent === undefined && squad === undefined ? recipient : undefined;
    const team = squad ?? (auto && "squadID" in auto ? auto.squadID : undefined);
    const q = team === undefined ? undefined : squadByRef(s, team);
    const who = q ? undefined : agentByRef(s, agent ?? (auto && "agentID" in auto ? auto.agentID : "main"));
    const run = s.startBackground(turnID, q ? { squadID: q.id } : { agentID: who!.id }, said(needStr(a, "task")), optStr(a, "title"), projectID);
    return `Started “${run.data.title}” in the background with ${q ? `the squad ${q.name}` : who!.name} (run id: ${run.id}). Its result appears in this conversation when it is done.`;
  });
}

/** Fehler aus dem AgentStore als ToolError (die Meldung geht so an das Modell). */
export const toolGuard = <T>(f: () => T): T => {
  try { return f(); } catch (e) { throw e instanceof ToolError ? e : new ToolError(e instanceof Error ? e.message : String(e)); }
};

export function teamTools(ctx: ToolCtx): ToolDef[] {
  const { store } = ctx;
  const guard = toolGuard;
  return [
    {
      group: "team", write: false,
      spec: { name: "list_team", description: "Based's agents, squads and last seen execution devices (device_id). Tasks can be given to any of them with assign_task.", inputSchema: obj({}) },
      run: () => {
        const s = new AgentStore(store);
        const agents = s.agents(), squads = s.squads();
        const lines = ["Agents:", "- Main agent (id: " + MAIN_AGENT_ID + ")", ...agents.map((a) => `- ${a.name}${a.data.role ? ` — ${a.data.role}` : ""} (id: ${a.id})`)];
        lines.push("", squads.length ? "Squads:" : "No squads yet.");
        for (const q of squads) {
          const members = q.data.memberIDs.filter((m) => m !== q.data.leaderID).map((m) => s.agentName(m));
          lines.push(`- ${q.name} (id: ${q.id}) · lead: ${s.agentName(q.data.leaderID)} · members: ${members.join(", ") || "none"}`);
        }
        for (const p of s.projects()) {
          if (p.data.status === "active" && p.data.lead) lines.push(`Project ${p.name} (project_id: ${p.id}) · lead: ${s.agentName(p.data.lead.agentID)}`);
        }
        for (const { data } of s.devices()) lines.push(`- device_id: ${data.deviceID} · last seen ${new Date(data.seenAt).toISOString()}`);
        return lines.join("\n");
      },
    },
    {
      group: "team", write: true,
      spec: {
        name: "assign_task",
        description: "Give a task to one of Based's agents or to a squad (see list_team). It becomes a queued run that Based works on in the background; follow it with get_run.",
        inputSchema: obj({ device_id: str("Optional exact execution device from list_team. Waits if unavailable."), agent: str("Agent name or id (or “main”)"), squad: str("Squad name or id, instead of agent"), task: TASK, issue_task_id: str("Open GitHub request id from get_project. Links this review to the issue."), project_id: str("Project id the work belongs to") }, ["task"]),
      },
      run: (a) => guard(() => {
        const s = new AgentStore(store);
        const agent = optStr(a, "agent"), squad = optStr(a, "squad"), projectID = optStr(a, "project_id");
        if ((agent === undefined) === (squad === undefined)) throw new ToolError("Pass either agent or squad.");
        const issueID = optStr(a, "issue_task_id");
        const deviceID = a.device_id === undefined ? undefined : needStr(a, "device_id");
        if (issueID && projectID && s.task(issueID).data.projectID !== projectID) throw new ToolError("This issue belongs to a different project.");
        const assign = (to: Parameters<AgentStore["assign"]>[0]) => issueID
          ? s.assignIssue(issueID, to, said(needStr(a, "task")), deviceID)
          : { run: s.assign(to, said(needStr(a, "task")), { ...(projectID ? { projectID } : {}), ...(deviceID !== undefined ? { deviceID } : {}) }), duplicate: false };
        if (agent !== undefined) {
          const who = agentByRef(s, agent);
          const { run, duplicate } = assign({ agentID: who.id });
          if (duplicate) return `Already assigned (run id: ${run.id}, status: ${run.data.status}).`;
          return `Assigned to ${who.name} (run id: ${run.id}). It is queued and runs in Based.`;
        }
        const q = squadByRef(s, squad!);
        const { run, duplicate } = assign({ squadID: q.id });
        if (duplicate) return `Already assigned (run id: ${run.id}, status: ${run.data.status}).`;
        return `Assigned to the squad ${q.name}; its lead ${s.agentName(q.data.leaderID)} hands out the parts (run id: ${run.id}).`;
      }),
    },
    {
      // Kein „write“, aus demselben Grund wie `delegate_task`: der gestartete Lauf fragt für seine Änderungen selbst.
      // Ausgeführt wird es nur über `callForRun` (tools.ts), das die Nachricht kennt, zu der der Auftrag gehört.
      group: "team", write: false,
      spec: {
        name: START_BACKGROUND_TASK,
        description: "In the conversation with the user: hand over work that takes long or can run on its own. It runs beside the conversation, cannot see it, and its result appears there when done.",
        inputSchema: obj({ task: TASK, title: str("Short title the user sees"), agent: str("Optional override. Omit agent and squad to use the project lead or, without one, the main agent"), squad: str("Squad name or id, instead of agent"), project_id: str("Project id the work belongs to, for example the project the user has open") }, ["task"]),
      },
      run: () => { throw new ToolError("Background tasks start only from the conversation with the user in Based. Use assign_task instead."); },
    },
    {
      // Kein „write“: die Weitergabe ändert keinen Inhalt des Nutzers – jeder weitergegebene Lauf fragt für seine
      // eigenen Änderungen selbst („Ask before edits“). Sonst hinge die Leitung bei jeder Weitergabe an einer Freigabe.
      group: "team", write: false,
      spec: {
        name: "delegate_task",
        description: "For the lead of a squad: hand one part of the task to a member. The member works on it in its own run, in parallel, and cannot see this conversation.",
        inputSchema: obj({
          agent: str("The member's name or id"), task: TASK, parent_run: str("Your own run id, as given in your instructions"),
          depends_on: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 24,
            description: "Run IDs returned by earlier handoffs of this assignment. Wait for their results. Omit for parallel work." },
        }, ["agent", "task"]),
      },
      run: (a) => guard(() => {
        const s = new AgentStore(store);
        const ref = needStr(a, "agent").trim(), task = needStr(a, "task").trim();
        const parentID = optStr(a, "parent_run");
        let parent = parentID ? getRecord<RunData>(store, RUN_TYPE, parentID) : undefined;
        if (parentID && !parent) throw new ToolError(`No run with id ${parentID}. Use the run id from your instructions.`);
        // Ohne `parent_run` (Modelle lassen ihn gern weg): arbeitet gerade genau eine Leitung, gehört die Weitergabe zu ihr.
        if (!parent) {
          const leads = s.runs().filter((r) => r.data.status === "running" && typeof r.data.squadID === "string" && !r.data.squadPart && (!r.data.parentID || inConversation(r.data)));
          if (leads.length === 1) parent = leads[0];
          else if (leads.length > 1) throw new ToolError("Several leads are active. Specify parent_run from your instructions to keep the project and execution device.");
        }
        const dependsOn = Array.isArray(a.depends_on) ? [...new Set(a.depends_on.map(id => String(id).trim()))] : [];
        for (const id of dependsOn) {
          const part = s.run(id);
          if (!parent || !part || !isSquadPartOf(parent, part))
            throw new ToolError("Dependencies must be earlier parts of this assignment. Use their run IDs.");
        }
        let who: { id: string; name: string };
        if (parent?.data.squadID) {
          const lead = parent;
          const team = s.squads().find(q => q.id === lead.data.squadID);
          if (!team || team.data.leaderID !== parent.data.agentID || parent.data.squadPart || !["queued", "running"].includes(parent.data.status))
            throw new ToolError("The squad or lead changed. Review the assignment.");
          if (parent.data.projectID && !s.projects().some(p => p.id === lead.data.projectID && p.data.status === "active"))
            throw new ToolError("Choose an active project.");
          const members = squadMembers(team.data, s.agents());
          const memberID = /^main( agent)?$/i.test(ref) ? MAIN_AGENT_ID : ref;
          const exact = members.find(m => m.id === memberID);
          const found = exact ? [exact] : members.filter(m => m.name.toLowerCase() === ref.toLowerCase());
          if (found.length !== 1) throw new ToolError("Choose one current squad member by ID.");
          who = found[0]!;
          const prior = s.runs().find(r => isSquadPartOf(lead, r) && r.data.agentID === who.id && r.data.instructions === task);
          if (prior) {
            const deps = prior.data.dependsOn ?? [];
            if (deps.length !== dependsOn.length || dependsOn.some(id => !deps.includes(id)))
              throw new ToolError("This part already has different dependencies. Check the original handoff.");
            return `Handed to ${who.name} (run id: ${prior.id}).`;
          }
        } else who = agentByRef(s, ref);
        const run = s.assign({ agentID: who.id }, said(task), {
          dependsOn,
          ...(parent ? { parentID: parent.id } : {}),
          ...(parent?.data.projectID ? { projectID: parent.data.projectID } : {}),
          ...(typeof parent?.data.squadID === "string" ? { squadID: parent.data.squadID, squadPart: true } : {}),
        });
        return `Handed to ${who.name} (run id: ${run.id}).`;
      }),
    },
  ];
}
