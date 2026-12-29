// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Läufe, Inbox, Hauptagent und Projekte (BSD-221 Teil 3). Die Texte folgen dem, was die CLI erwartet (`runs.ts`).
import { derivedID } from "@based/core";
import { saveQuickCapture } from "../inbox/capture.js";
import { NOTIFICATION_TYPE, type NotificationData } from "../inbox/notifications.js";
import { triggerOf, type RoutineTrigger } from "../agents/routines.js";
import { scheduleActivity } from "../agents/activity.js";
import { workspaceEvents } from "../calendar/workspace.js";
import { CHECK_IN_ID } from "../agents/checkIn.js";
import { AgentStore } from "../agents/store.js";
import { AGENT_TYPE, defaultMainAgent, getRecord, MAIN_AGENT_ID, toMs, type AgentData, type ProjectStatus } from "../agents/records.js";
import { dueItems } from "../home/due.js";
import { listConnections } from "../mcp/connections.js";
import { Permissions } from "../agents/permissions.js";
import { limitSchema, needStr, obj, optStr, S, str, ToolError, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";
import { createProjectText, getProjectText, getRunText, inboxText, listProjectsText, listRunsText, resolveInboxText, updateProjectStatusText } from "./runs.js";

/** Was `parseSchedule` liest (lokale Zeit des Geräts bzw. Servers). */
const timing = {
  device_id: str("Optional execution device ID from list_team. Runs wait for that device."),
  timeZone: str("IANA time zone, for example Europe/Berlin. Specify the user's zone for clock times."),
  budget_eur: { type: "number", minimum: 0, description: "Maximum euros per run. Defaults to the task budget." },
};
const SCHEDULE_FORMS = "“daily 07:30”, “weekdays 18:00”, “weekly mon,thu 09:00”, “monthly 1 08:00”, “every 2h”, “every 2d 08:00” (every second day), “hourly” or once “2026-12-01 09:00” (local time)";

export function agentTools(ctx: ToolCtx): ToolDef[] {
  const { store } = ctx;
  const limit = (a: Record<string, unknown>) => (typeof a.limit === "number" ? a.limit : undefined);
  return [
    {
      group: "agents", write: true,
      spec: { name: "capture_idea", description: "Keep a quick idea in Inbox. Reuse the same capture_id for offline replay. If enabled, the server elaborates it in the owner's chosen destination.",
        inputSchema: obj({ capture_id: str("Stable capture ID, up to 160 characters"), text: str("Idea, up to 6000 characters") }, ["capture_id", "text"]) },
      run: (a) => {
        const id = needStr(a, "capture_id").trim(), text = needStr(a, "text").trim();
        if (!id || id.length > 160 || !text || text.length > 6000) throw new ToolError("Supply a stable ID and a short idea.");
        const pageID = saveQuickCapture(store, { source: "mcp", id, text, at: Date.now() });
        return JSON.stringify({ source: "mcp", capture_id: id, pageID });
      },
    },
    {
      group: "agents", write: false,
      spec: { name: "get_capture", description: "Read the original Inbox page and idea status, reason, run and filed page by capture ID.",
        inputSchema: obj({ source: { type: "string", enum: ["mcp", "watch", "share", "inbox"] }, capture_id: str("Original capture ID") }, ["source", "capture_id"]) },
      run: (a) => {
        const source = needStr(a, "source"), id = needStr(a, "capture_id").trim();
        const receiptID = derivedID("capture-inbox-v1", source, id);
        const data = getRecord<NotificationData>(store, NOTIFICATION_TYPE, receiptID)?.data;
        if (!data || data.kind !== "capture" || data.captureID !== id) throw new ToolError("Unknown capture.");
        return JSON.stringify({ receiptID, pageID: data.target?.id, idea: data.captureIdea, file: data.captureFiling });
      },
    },
    {
      group: "agents", write: false,
      spec: {
        name: "list_runs",
        description: "Agent runs (chat turns, main agent, sub-agents, schedules), newest first, with status, kind, start time and cost.",
        inputSchema: obj({ status: str("Queued, Running, Needs you, Done, Failed or Cancelled"), limit: limitSchema }),
      },
      run: (a) => listRunsText(store, { status: optStr(a, "status"), limit: limit(a) }),
    },
    {
      group: "agents", write: false,
      spec: { name: "get_run", description: "One run: status, agent, times, usage and cost, instructions, result and sub-runs.", inputSchema: obj({ run_id: str("Run id") }, ["run_id"]) },
      run: (a) => getRunText(store, needStr(a, "run_id")),
    },
    {
      group: "agents", write: false,
      spec: { name: "inbox", description: "What needs the user: runs waiting for an answer or approval.", inputSchema: obj({}) },
      run: () => inboxText(store),
    },
    // BSD-221 Teil 3e: dem Hauptagenten einen Auftrag geben (wie das Eingabefeld auf der Startseite, ADR 0013). Der
    // Auftrag erscheint als Karte auf Home; ausgeführt wird er von Based (App oder Server mit Modellzugang).
    {
      group: "agents", write: true,
      spec: {
        name: "ask_main_agent",
        description: "Give Based's main agent a task in plain words (like typing it on Based's Home). It shows up as a task card there and runs with the user's permission rules; check progress with list_runs.",
        inputSchema: obj({ task: { type: "string", minLength: 1, maxLength: 4000, description: "What the main agent should do" } }, ["task"]),
      },
      run: (a) => {
        new AgentStore(store).createTask(needStr(a, "task").trim(), { source: "mcp" });
        // ohne Kennung: der Lauf entsteht erst, wenn Based den Auftrag aufnimmt (`based ask --wait` sagt das ehrlich)
        return "Sent to the main agent. It appears on Based's Home and runs there; its run shows up in list_runs once Based picks it up.";
      },
    },
    {
      group: "agents", write: true,
      spec: {
        name: "resolve_inbox",
        description: "Allow or deny a local tool approval with the user's `allow based.resolve_inbox` rule. Project, server and protected requests always need the user in Based.",
        inputSchema: obj({ run_id: str("Run id"), decision: str("allow | deny") }, ["run_id", "decision"]),
      },
      run: (a) => {
        const runID = needStr(a, "run_id");
        // Freigaben von außen nur mit ausdrücklicher Regel (wie in der Mac-App); ohne Regel nie.
        const main = getRecord<AgentData>(store, AGENT_TYPE, MAIN_AGENT_ID)?.data ?? defaultMainAgent();
        const v = Permissions.from(main.permissions?.rules ?? "", main.permissions?.mode ?? "askEdits").ruleVerdict({ tool: "based.resolve_inbox", argument: runID });
        if (v?.effect !== "allow") throw new ToolError("Answering approvals from outside Based needs the rule `allow based.resolve_inbox` (Settings → Agents).");
        return resolveInboxText(store, { run_id: runID, decision: needStr(a, "decision") });
      },
    },
    {
      group: "agents", write: false,
      spec: { name: "list_projects", description: "Projects with status, goal and run count; filter by status (active, paused, done).", inputSchema: obj({ status: str("active, paused or done"), limit: limitSchema }) },
      run: (a) => listProjectsText(store, { status: optStr(a, "status"), limit: limit(a) }),
    },
    {
      group: "agents", write: false,
      spec: { name: "get_project", description: "One project: status, goal, its tasks with how many are done and open, the tracker to add tasks to, project page and recent runs (by id or name). Use it for “what is done?” in a project.", inputSchema: obj({ project_id: str("Project id or name") }, ["project_id"]) },
      run: (a) => getProjectText(store, needStr(a, "project_id")),
    },
    // BSD-221 Teil 3d: Projekte schreiben
    {
      group: "agents", write: true,
      spec: {
        name: "create_project",
        description: "Create a project (with an overview page for dated updates). Use it when the user starts a new goal that will have several chats, runs or pages; check list_projects first so you don't create a duplicate.",
        inputSchema: obj({ name: str("Short project name"), goal: str("One sentence: what done looks like"), status: str("Optional: Active (default) | Paused | Done") }, ["name"]),
      },
      run: (a) => createProjectText(store, { name: needStr(a, "name"), goal: optStr(a, "goal"), status: optStr(a, "status") }),
    },
    {
      group: "agents", write: true,
      spec: {
        name: "update_project_status",
        description: "Post a short dated update to a project's page, optionally changing its status. Use it after finishing something worth knowing in a project.",
        inputSchema: obj({ project: str("Project id or name"), update: str("What happened, one or two sentences"), status: str("Optional: Active | Paused | Done") }, ["project", "update"]),
      },
      run: (a) => updateProjectStatusText(store, { project: needStr(a, "project"), update: needStr(a, "update"), status: optStr(a, "status") }),
    },
    {
      group: "agents", write: true,
      spec: {
        name: "update_project",
        description: "Ask the user to change a project: name, goal, status, monthly budget in € (0 stops paid runs, clear_budget removes the limit), and its context pack: pages every agent run in the project reads first (page ids; [] clears).",
        inputSchema: obj({ project: str("Project id or name"), name: S, goal: S, status: str("active | paused | done"), budget_eur: { type: "number", minimum: 0 }, clear_budget: { type: "boolean" }, context_pages: { type: "array", items: { type: "string" }, maxItems: 12, description: "Page ids for the context pack" } }, ["project"]),
      },
      run: (a) => {
        const agents = new AgentStore(store);
        const ref = needStr(a, "project");
        const p = agents.projects().find((x) => x.id === ref) ?? agents.projects().find((x) => x.name.toLowerCase() === ref.toLowerCase());
        if (!p) throw new ToolError(`No project “${ref}” (list_projects shows them).`);
        const status = optStr(a, "status")?.toLowerCase();
        if (status !== undefined && !["active", "paused", "done"].includes(status)) throw new ToolError("status must be active, paused or done");
        const patch: Parameters<AgentStore["updateProject"]>[1] = {};
        if (optStr(a, "name")) patch.name = optStr(a, "name")!;
        if (optStr(a, "goal") !== undefined) patch.goal = optStr(a, "goal")!;
        if (status) patch.status = status as ProjectStatus;
        if (a.clear_budget === true && a.budget_eur !== undefined) throw new ToolError("Choose budget_eur or clear_budget, not both.");
        if (a.clear_budget === true) patch.budgetEUR = null;
        else if (typeof a.budget_eur === "number") patch.budgetEUR = a.budget_eur;
        if (Array.isArray(a.context_pages)) {
          const ids = a.context_pages.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim());
          const missing = ids.filter((id) => !store.blocks.get(id) || !["page", "databasePage"].includes(store.blocks.get(id)!.type));
          if (missing.length) throw new ToolError(`Not a page: ${missing.join(", ")} (search finds page ids).`);
          patch.contextPages = ids.length ? ids : null;
        }
        if (Object.keys(patch).length === 0) return "Nothing to change.";
        agents.updateProject(p.id, patch);
        return `Updated project “${patch.name ?? p.name}”: ${Object.keys(patch).join(", ")}`;
      },
    },
    {
      group: "agents", write: true, destructive: true,
      spec: {
        name: "trash_project",
        description: "Delete a project: ask the user, then move it to the Trash with its page and open requests. Its tasks stay in Tasks, finished runs stay, unfinished runs stop and its routines pause. Restorable with restore_project.",
        inputSchema: obj({ project: str("Project id or name") }, ["project"]),
      },
      run: (a) => {
        const agents = new AgentStore(store);
        const ref = needStr(a, "project");
        const p = agents.projects().find((x) => x.id === ref) ?? agents.projects().find((x) => x.name.toLowerCase() === ref.toLowerCase());
        if (!p) throw new ToolError(`No project “${ref}” (list_projects shows them).`);
        agents.trashProject(p.id);
        return `Moved the project “${p.name}” to the Trash (id: ${p.id}). restore_project brings it back.`;
      },
    },
    {
      group: "agents", write: true,
      spec: {
        name: "restore_project",
        description: "Bring a deleted project back from the Trash with its page and open requests. Its routines stay paused.",
        inputSchema: obj({ project: str("Project id or name") }, ["project"]),
      },
      run: (a) => {
        const agents = new AgentStore(store);
        const ref = needStr(a, "project");
        const all = agents.trashedProjects();
        const p = all.find((x) => x.id === ref) ?? all.find((x) => x.name.toLowerCase() === ref.toLowerCase());
        if (!p) throw new ToolError(all.length ? `No project “${ref}” in the Trash. There: ${all.map((x) => `${x.name} (id: ${x.id})`).join(", ")}` : "No projects in the Trash.");
        agents.restoreProject(p.id);
        return `Restored the project “${p.name}” (id: ${p.id}). Its routines stay paused.`;
      },
    },
    {
      group: "agents", write: false,
      spec: { name: "list_schedules", description: "Scheduled agent runs: when, what, next run, on or off.", inputSchema: obj({}) },
      run: () => {
        const agents = new AgentStore(store);
        const all = agents.schedules().filter((s) => s.id !== CHECK_IN_ID); // steht in den Einstellungen
        const defaultBudget = agents.main().perTaskEUR ?? 0.5;
        if (all.length === 0) return "No schedules.";
        const runs = agents.runs(), now = Date.now();
        const events = all.some(s => triggerOf(s.data)?.serverCalendar) ? workspaceEvents(store) : [];
        return all.map((s) => {
          const { trigger, nextMs, last, missed } = scheduleActivity(s, runs, triggerOf(s.data)?.serverCalendar ? events : [], now);
          const next = !s.data.enabled ? "" : nextMs !== undefined ? " · next " + new Date(nextMs).toISOString().slice(0, 16).replace("T", " ") + " UTC"
            : trigger ? " · next matching " + trigger.event + (trigger.databaseID ? " in " + trigger.databaseID : "") : "";
          const result = last ? " · last " + last.status + " (get_run " + last.id + ") " + (last.result ?? "").slice(0, 140) : " · no result yet";
          return `- ${trigger?.event ?? s.data.when} — ${s.data.prompt.split("\n")[0]!.slice(0, 120)} (id: ${s.id}) · ${s.data.enabled ? "on" : "off"}${next}${s.data.when ? " · " + (s.data.timeZone ?? "no saved time zone (host local)") : ""} · €${s.data.budgetEUR ?? defaultBudget}/run${result} · missed ${missed}${s.data.deviceID ? " · device " + s.data.deviceID : ""}`;
        }).join("\n");
      },
    },
    // BSD-591: Zeitplan direkt anlegen (vorher nur über ask_main_agent). Läuft als Hauptagent mit dessen Regeln und Budget.
    {
      group: "agents", write: true,
      spec: {
        name: "create_schedule",
        description: "Create a main-agent routine with either when and timeZone or an event trigger. Subject to approval. Calendar triggers use the Based calendar on the server.",
        inputSchema: obj({
          ...timing, name: str("Short name shown in Based"),
          when: str(SCHEDULE_FORMS),
          trigger: obj({
            event: { type: "string", enum: ["row.created", "row.changed", "page.created", "calendar.event", "capture.received", "mail.received", "call.transcribed"] },
            databaseID: S, propertyID: S, equals: S, titleContains: S, fromContains: S,
            leadMinutes: { type: "integer", minimum: 0, maximum: 1440 },
          }, ["event"]),
          prompt: { type: "string", minLength: 1, maxLength: 4000, description: "What the agent should do each time" },
          project: str("Project id or name (optional)"),
          enabled: { type: "boolean", description: "Start turned on (default true)" },
        }, ["prompt"]),
      },
      run: (a) => {
        const agents = new AgentStore(store);
        const prompt = needStr(a, "prompt").trim();
        const event = a.trigger as Omit<RoutineTrigger, "kind"> | undefined;
        if (event && (a.when !== undefined || a.timeZone !== undefined)) throw new ToolError("Use either trigger or when with timeZone.");
        const when = event ? "" : needStr(a, "when").trim();
        const ref = optStr(a, "project");
        let projectID: string | undefined;
        if (ref) {
          const p = agents.projects().find((x) => x.id === ref) ?? agents.projects().find((x) => x.name.toLowerCase() === ref.toLowerCase());
          if (!p) throw new ToolError(`No project “${ref}” (list_projects shows them).`);
          projectID = p.id;
        }
        const name = optStr(a, "name")?.trim() || prompt.split("\n")[0]!.slice(0, 80);
        let s: ReturnType<AgentStore["createSchedule"]>;
        try {
          s = agents.createSchedule(name, when, prompt, {
            ...(a.device_id !== undefined ? { deviceID: needStr(a, "device_id") } : {}),
            ...(event ? { trigger: { ...event, kind: "event", ...(event.event === "calendar.event" ? { serverCalendar: true } : {}) } as RoutineTrigger } : {}),
            ...(typeof a.timeZone === "string" ? { timeZone: a.timeZone } : {}), ...(typeof a.budget_eur === "number" ? { budgetEUR: a.budget_eur } : {}), ...(projectID ? { projectID } : {}), ...(typeof a.enabled === "boolean" ? { enabled: a.enabled } : {}) });
        } catch (e) { throw new ToolError(`${e instanceof Error ? e.message : String(e)} Use ${SCHEDULE_FORMS}.`); }
        if (event) return `Scheduled “${s.name}” · ${triggerOf(s.data)?.event} (id: ${s.id}) · ${s.data.enabled ? "on" : "off"}`;
        const next = s.data.nextAt !== undefined ? ` · next ${new Date(toMs(s.data.nextAt)).toISOString().slice(0, 16).replace("T", " ")} UTC` : " · no future run";
        return `Scheduled “${s.name}” · ${s.data.when} (id: ${s.id}) · ${s.data.enabled ? "on" : "off"}${next}`;
      },
    },
    {
      group: "agents", write: true, destructive: true,
      spec: {
        name: "update_schedule",
        description: "Change a schedule: turn it on or off, change when it runs or what it does, or delete it. New schedules: create_schedule.",
        inputSchema: obj({ ...timing, clear_device: { type: "boolean", description: "Allow future runs to execute on any eligible runner." }, id: str("Schedule id"), enabled: { type: "boolean" }, when: str(SCHEDULE_FORMS), prompt: S, delete: { type: "boolean" } }, ["id"]),
      },
      run: (a) => {
        const agents = new AgentStore(store);
        const id = needStr(a, "id");
        const schedule = agents.schedules().find((s) => s.id === id && s.id !== CHECK_IN_ID);
        if (!schedule) throw new ToolError(`No schedule ${id} (list_schedules shows them).`);
        if (triggerOf(schedule.data) && (a.when !== undefined || a.timeZone !== undefined)) throw new ToolError("Event routines have no clock time or time zone.");
        if (a.delete === true) { agents.deleteSchedule(id); return "Deleted the schedule."; }
        const patch: Parameters<AgentStore["updateSchedule"]>[1] = {};
        if (a.clear_device === true && a.device_id !== undefined) throw new ToolError("Choose device_id or clear_device, not both.");
        if (a.clear_device === true) patch.deviceID = null;
        else if (a.device_id !== undefined) patch.deviceID = needStr(a, "device_id");
        if (typeof a.timeZone === "string") patch.timeZone = a.timeZone;
        if (typeof a.budget_eur === "number") patch.budgetEUR = a.budget_eur;
        if (typeof a.enabled === "boolean") patch.enabled = a.enabled;
        if (optStr(a, "when")) patch.when = optStr(a, "when")!;
        if (optStr(a, "prompt")) patch.prompt = optStr(a, "prompt")!;
        if (Object.keys(patch).length === 0) return "Nothing to change.";
        try { agents.updateSchedule(id, patch); } catch (e) { throw new ToolError(e instanceof Error ? e.message : String(e)); }
        return `Updated the schedule: ${Object.keys(patch).join(", ")}`;
      },
    },
    {
      group: "agents", write: false,
      spec: {
        name: "due",
        description: "What is due across all databases with a date and a status: rows between two dates (default: overdue up to 7 days ahead).",
        inputSchema: obj({ from: str("YYYY-MM-DD"), to: str("YYYY-MM-DD"), limit: limitSchema }),
      },
      run: (a) => {
        const at = (k: string, fallback: number) => {
          const v = optStr(a, k);
          if (v === undefined) return fallback;
          const t = Date.parse(v);
          if (Number.isNaN(t)) throw new ToolError(`${k} must be a date like 2026-11-20`);
          return t;
        };
        const now = Date.now();
        const max = limit(a) ?? 50, all = dueItems(store, at("from", now - 365 * 86_400_000), at("to", now + 7 * 86_400_000) + 86_399_999), items = all.slice(0, max);
        if (items.length === 0) return "Nothing due in that range.";
        return items.map((d) => `- ${new Date(d.dueMs).toISOString().slice(0, d.allDay ? 10 : 16).replace("T", " ")}${d.dueMs < now ? " (overdue)" : ""} — ${d.title || "Untitled"} (id: ${d.rowID}) in “${d.databaseTitle}”`).join("\n")
          + (all.length > max ? `\n… ${all.length - max} more, all due later. Narrow the dates or raise limit.` : "");
      },
    },
    {
      group: "agents", write: false,
      spec: { name: "list_connections", description: "MCP connections set up in Based: name, transport, on or off. Secrets are never shown.", inputSchema: obj({}) },
      run: () => {
        const all = listConnections(store);
        if (all.length === 0) return "No connections.";
        return all.map((c) => `- ${c.name || "Untitled"} (id: ${c.id}) — ${c.data.transport}${c.data.url ? ` ${c.data.url.replace(/[?#].*$/, "")}` : c.data.command ? ` ${c.data.command}` : ""} · ${c.data.enabled ? "on" : "off"}`).join("\n");
      },
    },
  ];
}
