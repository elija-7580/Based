// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eingang (Elija 11.12.2026: Benachrichtigungen und „For you“ wie bei Macro): Werkzeuge, mit denen sich ein Agent von
// selbst meldet (`notify_user`) und Vorschläge für „For you“ ablegt (`add_suggestion`, `list_suggestions`). Beide
// ändern keinen Inhalt des Menschen, deshalb ohne Rückfrage; Mengen sind im InboxStore begrenzt.
import { AgentStore } from "../agents/store.js";
import { InboxStore } from "../inbox/store.js";
import { parseSchedule } from "../agents/schedule.js";
import { declinedRoutines, isWaiting, scheduleInWords } from "../inbox/suggestions.js";
import { inboxRows } from "../inbox/notifications.js";
import { dailyOverview } from "./dailyOverview.js";
import { dueItems } from "../home/due.js";
import { dayStart } from "../home/brief.js";
import { RUN_TYPE, listRecords, toMs, type RunData } from "../agents/records.js";
import { bool, needStr, obj, optStr, str, ToolError, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";

export function inboxTools(ctx: ToolCtx): ToolDef[] {
  const { store } = ctx;
  const inbox = () => new InboxStore(store, new AgentStore(store));
  const guard = <T>(f: () => T): T => {
    try { return f(); } catch (e) { throw e instanceof ToolError ? e : new ToolError(e instanceof Error ? e.message : String(e)); }
  };
  /** Zeilen einer Rubrik, gekürzt auf `max` mit „… N more“. */
  const section = <T>(title: string, items: readonly T[], line: (item: T) => string, max: number): string[] =>
    items.length ? [`## ${title} (${items.length})`, ...items.slice(0, max).map((x) => line(x)), ...(items.length > max ? [`- … ${items.length - max} more`] : [])] : [];
  const day = (ms: number, allDay: boolean) => {
    const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}${allDay ? "" : ` ${two(d.getHours())}:${two(d.getMinutes())}`}`;
  };
  return [
    {
      // „KI überall“ (Elijá, 11.12.2026): ein Aufruf trägt zusammen, was über alle Bereiche ansteht – für Briefings,
      // Routinen und die Frage „was steht an?“. Nur lesen; Kalender und Mail haben eigene Werkzeuge (siehe Fußzeile).
      group: "team", write: false,
      spec: {
        name: "overview",
        description: "Everything that is going on for the user, across all areas of Based, in one call: what is overdue and due soon, agent runs that wait for them, unread notifications, open “For you” suggestions and what agents finished recently. Start here for a briefing, a daily or weekly summary, or “what's on my plate?”.",
        inputSchema: obj({
          days: { type: "integer", minimum: 1, maximum: 31, description: "How many days ahead to look for due items (default 7)" },
          home: bool("Use the Daily Home view for today's tasks, pending decisions, active work and undated tasks. Omit days."),
          include_older: bool("With home only, include older open tasks beyond the usual 90 days."),
        }),
      },
      run: (a) => {
        const now = Date.now();
        if (a.home === true) {
          if (a.days !== undefined) throw new ToolError("For Daily Home omit days.");
          return dailyOverview(store, now, { includeOlder: a.include_older === true });
        }
        if (a.include_older === true) throw new ToolError("Set home to true to include older tasks.");
        const days = typeof a.days === "number" ? a.days : 7;
        const today = dayStart(now), tomorrow = dayStart(now, 1);
        const due = dueItems(store, today - 365 * 86_400_000, dayStart(now, days + 1) - 1);
        const dueLine = (d: (typeof due)[number]) => `- ${day(d.dueMs, d.allDay)} — ${d.title || "Untitled"} (id: ${d.rowID}) in “${d.databaseTitle}”`;
        const runs = listRecords<RunData>(store, RUN_TYPE);
        const runLine = (r: (typeof runs)[number]) => `- ${r.data.title || r.name || "Run"} (run id: ${r.id})${r.data.result ? `: ${r.data.result.split("\n")[0]!.slice(0, 160)}` : ""}`;
        const snap = inbox().snapshot();
        const unread = inboxRows(snap.notifications, { status: "unread" });
        const out = [
          ...section("Overdue", due.filter((d) => d.dueMs < today), dueLine, 15),
          ...section("Due today", due.filter((d) => d.dueMs >= today && d.dueMs < tomorrow), dueLine, 15),
          ...section(`Due in the next ${days} days`, due.filter((d) => d.dueMs >= tomorrow), dueLine, 15),
          ...section("Waiting for the user", runs.filter((r) => r.data.status === "needsYou").sort((x, y) => x.data.startedAt - y.data.startedAt), runLine, 10),
          ...section("Unread notifications", unread, (r) => `- ${[r.head.title, r.head.subject, r.head.body].filter(Boolean).join(" · ")}${r.items.length > 1 ? ` (${r.items.length})` : ""} (ids: ${r.items.map((i) => i.id).join(", ")})`, 15),
          ...section("Open suggestions (For you)", snap.suggestions.filter((s) => isWaiting(s.data)), (s) => `- ${s.data.title} (${s.data.kind}, id: ${s.id})`, 10),
          ...section("Finished by agents in the last 24 hours", runs.filter((r) => (r.data.status === "done" || r.data.status === "failed") && r.data.endedAt !== undefined && toMs(r.data.endedAt) > now - 86_400_000), (r) => `${runLine(r)}${r.data.status === "failed" ? " [failed]" : ""}`, 10),
        ];
        const more = "Not in this list: calendar events (workspace_calendar_find and calendar_events) and mail (mail_list), if those tools are available to you.";
        return out.length ? `${out.join("\n")}\n\n${more}` : `Nothing is due, waiting or unread right now.\n\n${more}`;
      },
    },
    {
      // „KI überall, auch schreiben“ (Elijá, 11.12.2026): Eingang aufräumen wie der Mensch mit `e` – nichts wird
      // gelöscht, „Done“ lässt sich in Based zurücknehmen.
      group: "team", write: true,
      spec: {
        name: "resolve_notifications",
        description: "Mark the user's notifications as done (out of the inbox) or as read; ids from overview. Use it after you handled what a notification was about. Nothing is deleted; the user can undo “done” in Based.",
        inputSchema: obj({ ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 200 }, as: { type: "string", enum: ["done", "read"], description: "Default done" } }, ["ids"]),
      },
      run: (a) => guard(() => {
        const ids = a.ids as string[];
        const changed = optStr(a, "as") === "read" ? inbox().seen(ids) : inbox().done(ids);
        return changed.length ? `${optStr(a, "as") === "read" ? "Marked as read" : "Marked as done"}: ${changed.length} notification${changed.length === 1 ? "" : "s"}.` : "Nothing changed: they are unknown or already in that state.";
      }),
    },
    {
      group: "team", write: true,
      spec: {
        name: "settle_suggestion",
        description: "Close a suggestion on the user's “For you” list: done (it was handled) or dismissed (not useful). Ids from list_suggestions.",
        inputSchema: obj({ id: str("Suggestion id"), as: { type: "string", enum: ["done", "dismissed"] } }, ["id", "as"]),
      },
      run: (a) => guard(() => {
        const s = inbox().settleSuggestion(needStr(a, "id"), needStr(a, "as") as "done" | "dismissed", "agent");
        return `“${s.data.title}” is ${s.data.status}.`;
      }),
    },
    {
      group: "team", write: false,
      spec: {
        name: "notify_user",
        description: "Send the user a notification in Based (it shows under Notifications and on Home). Use it when something needs their attention and they are not watching: a result is ready, you are blocked, something looks wrong. One or two sentences; not for progress chatter.",
        inputSchema: obj({ body: { type: "string", minLength: 1, maxLength: 280, description: "What they should know, in one or two sentences" }, title: { type: "string", maxLength: 120, description: "Optional first line instead of “<agent> pinged you”" }, page_id: str("Page or row the notification is about; clicking it opens that page") }, ["body"]),
      },
      run: (a, run) => guard(() => {
        const title = optStr(a, "title"), pageID = optStr(a, "page_id");
        inbox().ping({ body: needStr(a, "body"), agent: run.actor.name, ...(title ? { title } : {}), ...(pageID ? { pageID } : {}) });
        return "The user has been notified.";
      }),
    },
    {
      group: "team", write: false,
      spec: {
        name: "list_suggestions",
        description: "The open suggestions on the user's “For you” list (title, kind, importance), and the routines the user declined. Read it before add_suggestion so nothing is suggested twice and nothing declined comes back.",
        inputSchema: obj({}),
      },
      run: () => {
        const all = inbox().suggestions();
        const open = all.filter((s) => isWaiting(s.data));
        // Elijá 24.12.2026: ein Nein gilt. Abgelehnte Automationen stehen hier, damit der Agent sie nicht umformuliert wiederbringt.
        const declined = declinedRoutines(all, new Set(new AgentStore(store).schedules().map((x) => x.id))).slice(0, 40);
        return [
          open.length ? open.map((s) => `- ${s.data.title} (${s.data.kind}, importance ${s.data.importance}, id: ${s.id})`).join("\n") : "No open suggestions.",
          ...(declined.length ? ["", "Declined routines (the user said no; do not suggest these or a reworded version again):", ...declined.map((s) => `- ${s.data.title} · ${parseSchedule(s.data.routine!.when) ? scheduleInWords(s.data.routine!.when) : "schedule not readable"}`)] : []),
        ].join("\n");
      },
    },
    {
      group: "team", write: false,
      spec: {
        name: "add_suggestion",
        description: "Put a suggestion on the user's “For you” list. kind “entity”: something they do themselves (pass page_id of the page or row it is about). kind “prompt”: something an agent can do for them; they start it with one click (pass prompt with the full instructions and sends with one sentence on what it will create or change). kind “routine”: a repeating job they can turn on (pass when, e.g. “weekdays 08:00”, and prompt). A routine is only prepared: it is created and starts running when the user turns it on, and they see the schedule and the full prompt first. A routine the user declined is refused.",
        inputSchema: obj({
          kind: { type: "string", enum: ["entity", "prompt", "routine"] },
          title: { type: "string", minLength: 1, maxLength: 80, description: "What to do, 6 to 12 words" },
          summary: { type: "string", maxLength: 400, description: "Why, in under 40 words; only what you actually read" },
          importance: { type: "integer", minimum: 0, maximum: 100, description: "0–100 (default 50); higher sorts first" },
          action: { type: "string", enum: ["reply", "review", "follow_up"], description: "For kind entity (default review)" },
          page_id: str("For kind entity: the page or row it is about"),
          topic: { type: "string", maxLength: 40, description: "Optional area to group by, e.g. “Launch”" },
          prompt: { type: "string", maxLength: 8000, description: "For prompt and routine: the full instructions for the agent" },
          sends: { type: "string", maxLength: 200, description: "For prompt: one sentence on what the run creates or changes" },
          when: str("For routine: “daily 07:00”, “weekdays 18:00”, “weekly mon,thu 09:00”, “every 2d 08:00”, “monthly 1 08:00” (a fixed time; no intervals in minutes or hours)"),
        }, ["kind", "title"]),
      },
      run: (a) => guard(() => {
        const kind = needStr(a, "kind") as "entity" | "prompt" | "routine";
        const pageID = optStr(a, "page_id");
        const opt = (k: string, as = k) => { const v = optStr(a, k); return v ? { [as]: v } : {}; };
        const s = inbox().addSuggestion({
          kind, title: needStr(a, "title"), ...(typeof a.importance === "number" ? { importance: a.importance } : {}),
          ...opt("summary"), ...opt("action"), ...opt("topic"), ...opt("prompt"), ...opt("sends"), ...opt("when"),
          ...(pageID ? { about: [{ type: store.blocks.get(pageID)?.parent.startsWith("d:") ? "row" : "page", id: pageID }] } : {}),
        });
        return `Added to For you: “${s.data.title}” (id: ${s.id}).`;
      }),
    },
  ];
}
