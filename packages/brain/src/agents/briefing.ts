// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID, type WorkspaceStore } from "@based/core";
import { joined, outside, unsourced, type Brief } from "./brief.js";
import { fromNamed } from "./namedSources.js";
import { calendarBriefing } from "../calendar/tool.js";
import { personalPriorities } from "../home/priorities.js";
import { briefingChanges, workspaceSources, type BriefingCursor, type BriefingSource } from "../home/sources.js";
import { linkMailSources } from "../mail/briefing.js";
import { commitmentStates, followUpSince } from "../memory/commitments.js";
import { dailyOverview } from "../tools/dailyOverview.js";
import { CHECK_IN_ID, inHours, isCheckIn } from "./checkIn.js";
import { companyVerdict } from "./companyPolicy.js";
import { isConversationTurn } from "./conversation.js";
import { Permissions } from "./permissions.js";
import { getRecord, MAIN_AGENT_ID, SCHEDULE_TYPE, type ScheduleData } from "./records.js";
import { waitsForUser } from "./taskState.js";
import { AgentStore } from "./store.js";

/** Only checkpoints and opaque fingerprints go on a successful run. Never cache the underlying mail or chat. */
export interface BriefingReceipt {
  atMs: number;
  cursors: BriefingCursor[];
  attention: string[];
  /** Identifiers only. A later turn still has to re-read the sources and obtain permission. */
  choices?: { id: string; key: string }[];
  answered?: string[];
}
export interface DailyRead {
  text: Brief;
  unchanged: boolean;
  receipt: BriefingReceipt;
  silent: BriefingReceipt;
}

export interface BriefingScope {
  previous: BriefingCursor[];
  mail: boolean;
  calendar: boolean;
  conversation: boolean;
  zone?: string;
}
export interface BriefingReaders {
  /** Whether this run may read the personal accounts behind the readers. Without it, every run may. */
  allowed?: (runID: string) => boolean;
  mail?: (nowMs: number, previous: readonly BriefingCursor[]) => Promise<BriefingSource[]>;
  calendars?: (nowMs: number, zone?: string) => Promise<BriefingSource[]>;
}

// Scoped by workspace, also for the second read when a confirmed tool resumes on another engine.
const readers = new WeakMap<WorkspaceStore, BriefingReaders>();
export function bindBriefingReaders(store: WorkspaceStore, host: BriefingReaders) {
  readers.set(store, host);
}

export const asksForBriefing = (text: string) =>
  /\b(?:daily briefing|morning briefing|brief me|what (?:needs me|should I do|matters|is important) today|what(?:'s| has) changed|what needs my attention|what have (?:I neglected|my agents finished)|what am I neglecting|what(?:'s| is) on my plate|tagesbriefing|tagesüberblick|morgenbriefing|was (?:ist heute wichtig|steht heute an|muss ich entscheiden|braucht meine Aufmerksamkeit|vernachlässige ich|hat sich (?:(?:heute|seit gestern|über Nacht) )?geändert))\b/iu.test(text);

/** Only the personal conversation and its opt-in watcher have access. A tool alias,
 * an unknown path or a missing argument must not turn a restricted read into a blanket one. */
function allows(perms: Permissions, ...tools: string[]) {
  return tools.every(name => {
    const verdict = (tool: string) => perms.ruleVerdict({ tool, argsUnknown: true, pathsUnknown: true }, false)?.effect;
    if (companyVerdict({ tool: "based." + name, argsUnknown: true, pathsUnknown: true }, false)) return false;
    const direct = verdict("based." + name);
    return (direct === "allow" || (!direct && perms.mode !== "ask")) &&
      [name, "mcp__based__" + name].every(n => !verdict(n) || verdict(n) === "allow");
  });
}

function scopeOf(store: WorkspaceStore, runID: string, nowMs: number) {
  const agents = new AgentStore(store, () => nowMs);
  const run = agents.run(runID)?.data;
  if (!run || run.status !== "running" || !run.lease || run.lease.until <= store.now() || run.via || run.external || run.agentID !== MAIN_AGENT_ID || run.projectID ||
    (!isCheckIn(run) && !isConversationTurn(run)) || (store.userID !== "me" && store.userID !== store.workspace.ownerID)) return;
  const settings = getRecord<ScheduleData>(store, SCHEDULE_TYPE, CHECK_IN_ID)?.data;
  if (isCheckIn(run) && (!settings?.enabled || !settings.checkIn || !inHours(settings.checkIn, nowMs, settings.timeZone))) return;
  const { rules, mode } = agents.main().permissions;
  const perms = Permissions.from(rules, mode);
  if (!allows(perms, "overview", "query_database", "get_project", "get_run")) return;
  const receipt = agents.runs().reduce<BriefingReceipt | undefined>((latest, { data: r }) => {
    const b = r.briefing;
    if (r.status !== "done" || !b || r.agentID !== MAIN_AGENT_ID || r.projectID || r.external ||
      (!isCheckIn(r) && !isConversationTurn(r)) || !Number.isFinite(b.atMs) || b.atMs > nowMs ||
      !Array.isArray(b.cursors) || !Array.isArray(b.attention) || !b.cursors.every(c => c && Array.isArray(c.seen) && (c.unshown === undefined || Array.isArray(c.unshown)))) return latest;
    return latest && latest.atMs >= b.atMs ? latest : b;
  }, undefined);
  const since = followUpSince(store, nowMs);
  const previous = (receipt?.cursors ?? []).map(c => since !== undefined && (c.source === "mail" || c.source === "chat")
    ? { ...c, gapFromMs: Math.min(c.gapFromMs ?? Infinity, since) } : c);
  const scope: BriefingScope = {
    previous, mail: allows(perms, "mail_list", "mail_read"),
    calendar: allows(perms, "calendar_events", "calendar_find", "workspace_calendar_find"),
    conversation: allows(perms, "read_chat", "search_chats"),
    ...(settings?.timeZone ? { zone: settings.timeZone } : {}),
  };
  return { scope, receipt, perms, agents, manual: isConversationTurn(run) };
}

export function briefingScope(store: WorkspaceStore, runID: string, nowMs: number) {
  return scopeOf(store, runID, nowMs)?.scope;
}

export async function readConnected(scope: BriefingScope, nowMs: number, host: BriefingReaders) {
  const missing = (source: string): BriefingSource => ({
    source, account: "unavailable", items: [], fromMs: nowMs - 86_400_000, toMs: nowMs,
    gap: "Access unavailable. Reply status unknown.",
  });
  const [mail, calendars] = await Promise.all([
    scope.mail ? host.mail?.(nowMs, scope.previous).catch(() => [missing("mail")]) : [missing("mail")],
    scope.calendar ? host.calendars?.(nowMs, scope.zone).catch(() => []) : [],
  ]);
  return [...(mail?.length ? mail : [missing("mail")]), ...(calendars?.length ? calendars :
    [calendarBriefing("disconnected", "Connected calendars", undefined, nowMs, scope.zone)]),
    ...(!scope.conversation ? [missing("chat")] : [])];
}

export async function collectBriefing(store: WorkspaceStore, runID: string, nowMs: number, connected?: readonly BriefingSource[]) {
  const before = briefingScope(store, runID, nowMs);
  if (!before) return;
  const host = readers.get(store) ?? {};
  const outside = connected ?? await readConnected(before, nowMs, host.allowed?.(runID) === false ? {} : host);
  // The account dialog, the run and its permissions may have changed while a host was waiting.
  const current = scopeOf(store, runID, nowMs);
  if (!current) return;
  const { scope, receipt, perms, agents } = current;
  const snapshot = agents.snapshot();
  const allowed = { ...scope, page: allows(perms, "read_page"), agent: true, github: allows(perms, "github_issue"), notion: allows(perms, "read_page") };
  const priorities = personalPriorities(store, snapshot, nowMs, undefined, true, allowed);
  const access = { ...allowed, priorities };
  const local = workspaceSources(store, nowMs, scope.previous, snapshot, access);
  const permitted = outside.filter(s => (s.source === "mail" && scope.mail) || (s.source === "calendar" && scope.calendar));
  const sources = [...local, ...linkMailSources(store, permitted)];
  if (!scope.mail || !scope.conversation || !scope.calendar) {
    const gaps = await readConnected(scope, nowMs, {});
    sources.push(...gaps.filter(s => (s.source === "mail" && !scope.mail) || (s.source === "chat" && !scope.conversation) ||
      (s.source === "calendar" && !scope.calendar)));
  }
  return { sources, access, receipt, snapshot, manual: current.manual };
}

export async function readBriefing(store: WorkspaceStore, runID: string, nowMs: number, connected?: readonly BriefingSource[]): Promise<DailyRead | undefined> {
  const read = await collectBriefing(store, runID, nowMs, connected);
  if (!read) return;
  const { sources, access, receipt, snapshot } = read;
  const previous = (receipt?.cursors ?? []).map(c => {
    if (!read.manual || !Array.isArray(c.unshown) || !c.unshown.length) return c;
    const pending = new Set(c.unshown);
    return { ...c, seen: c.seen.filter(id => !pending.has(id)) };
  });
  const { changes, next } = briefingChanges(sources, previous);
  const states = commitmentStates(store, sources, nowMs);
  const choices = states.flatMap(s => s.conflict ? [{ id: s.taskRowID, key: s.conflict.key }] : []);
  const answered = states.flatMap(s => s.followUp?.status === "answered"
    ? [derivedID("reply-received", s.taskRowID, String(s.followUp.dueMs))] : []);
  const attention = [
    ...states.flatMap(s => [s.conflict?.key, s.followUp && ["due", "unknown"].includes(s.followUp.status)
      ? derivedID("follow", s.taskRowID, String(s.followUp.dueMs), s.followUp.status) : undefined].filter((x): x is string => !!x)),
    ...snapshot.runs.filter(r => r.data.status === "needsYou").map(r => derivedID("ask", r.id, r.data.approval?.callID ?? "")),
    ...snapshot.tasks.filter(t => waitsForUser(t.data)).map(t => derivedID("ask", t.id, String(t.data.updatedAt))),
    ...access.priorities.due.filter(d => d.dueMs <= nowMs).map(d => derivedID("due", d.rowID, String(d.dueMs))),
    ...sources.filter(s => s.gap).map(s => derivedID("gap", s.source, s.account, s.gap!)),
  ];
  const known = new Set(receipt?.attention);
  const unchanged = !!receipt && attention.every(id => known.has(id)) && !changes.some(s => s.items.length);
  const stamp = { atMs: nowMs, attention, ...(answered.length ? { answered } : {}) };
  const text = dailyOverview(store, nowMs, { ...access, previous, prepared: sources, includeOlder: true });
  return { text: overviewLines(store, text, sources), unchanged, receipt: { ...stamp, cursors: next, ...(choices.length && { choices }) },
    silent: { ...stamp, cursors: briefingChanges(sources, previous, false).next } };
}

/** Die Übersicht Zeile für Zeile: Jede Angabe nennt die Kennung ihres Records. Was weder das tut noch aus Mail oder Kalender stammt, hat keine bekannte Quelle. */
function overviewLines(store: WorkspaceStore, text: string, sources: readonly BriefingSource[]): Brief {
  const links = sources.filter(s => s.source === "mail" || s.source === "calendar").flatMap(s => s.items.map(i => JSON.stringify(i.href)));
  return joined(text.split("\n").map(line => {
    const known = !line.startsWith("- ") || line === "- … more in Based" || links.some(link => line.includes(link));
    return fromNamed(store, line, known ? outside : unsourced);
  }), "\n");
}

/** Die Übersicht ohne Mail und Kalender, für einen Lauf, den eine App ausführt. */
export const overviewBrief = (store: WorkspaceStore, nowMs: number): Brief =>
  overviewLines(store, dailyOverview(store, nowMs, { page: true, github: true, notion: true, mail: true, conversation: true, includeOlder: true }), []);
