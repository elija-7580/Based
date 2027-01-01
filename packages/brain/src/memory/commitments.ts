// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import {
  calendarDayStart, derivedID, isTrashed, localDay, makeBlock, parseTypedDate, resolveDate, sortKeys, titleOf, WORKSPACE_TASKS_DATABASE_ID,
  type BlockProps, type DateValue, type Tx, type WorkspaceStore,
} from "@based/core";
import { z } from "zod";
import { CHECK_IN_DEFAULT, CHECK_IN_ID, inHours, isCheckIn } from "../agents/checkIn.js";
import { isConversationTurn } from "../agents/conversation.js";
import { fromMs, getRecord, listRecords, MAIN_AGENT_ID, RUN_TYPE, SCHEDULE_TYPE, toMs, type RunData, type ScheduleData } from "../agents/records.js";
import { dueRule, hiddenOnHome } from "../home/due.js";
import { confirmDeadline } from "../home/confirmDeadline.js";
import { containsForward } from "./quotes.js";
import type { BriefingItem, BriefingSource } from "../home/sourceState.js";

// One workspace-private record per task. Never copy a sender, subject, excerpt or account name
// into the task or a prompt. Reconstruct evidence from the currently readable sources only.
const TYPE = "agentCommitment";
const recordID = (id: string) => derivedID(TYPE, id);
const channelID = (s: BriefingSource) => derivedID("answer-channel", s.source, s.account);
const isChannel = (s: BriefingSource) => s.source === "mail" || s.source === "chat";
const day = (ms: number) => localDay(fromMs(ms));
const DAY_MS = 86_400_000;
const owner = (s: WorkspaceStore) => s.userID === "me" || (!!s.userID && s.userID === s.workspace.ownerID);

const decision = z.looseObject({
  key: z.string(), choice: z.enum(["accept", "keep", "separate", "later"]), atMs: z.number(), runID: z.string().optional(),
  before: z.string(), after: z.string(), evidence: z.array(z.string()),
});
const follow = z.looseObject({
  sinceMs: z.number(), dueMs: z.number(), channels: z.array(z.string()), runID: z.string().optional(),
  discardedAtDueMs: z.number().optional(),
  contact: z.string().optional(), project: z.string().optional(), period: z.string().optional(), thread: z.string().optional(),
  confirmations: z.array(z.looseObject({ sinceMs: z.number(), dueMs: z.number(), sentMs: z.number(), runID: z.string().optional() })).optional(),
  state: z.enum(["waiting", "paused", "done", "answered"]),
});
const agreement = z.looseObject({ v: z.literal(1), taskRowID: z.string(), decisions: z.array(decision), follow: follow.optional() });
type Agreement = z.infer<typeof agreement>;
type Follow = z.infer<typeof follow>;

export type CommitmentAction = { taskRowID: string; runID?: string } & (
  | { op: "resolve"; choice: "accept" | "keep" | "separate" | "later"; key: string }
  | { op: "follow" | "snooze"; dueMs: number }
  | { op: "discard"; key: string }
  | { op: "confirm_sent"; key: string; dueMs: number; sentMs: number }
  | { op: "pause" | "answered" | "done" | "undo" }
);
export interface CommitmentState {
  taskRowID: string;
  title: string;
  conflict?: { currentMs: number; proposedMs: number; question: string; evidence: BriefingItem[]; key: string; asked?: true };
  followUp?: { status: Follow["state"] | "due" | "unknown"; dueMs: number; key?: string; draft?: string; reason: string };
}

const automatic = /\b(out of office|auto(?:matic)?[ -]?(?:reply|response)|abwesenheits(?:notiz|meldung)|automatische antwort)\b/i;
const positive = /\b(?:confirmed|approved|agreed|works for me|sounds good|bestätigt|einverstanden|passt(?: für mich)?|zugesagt)\b/i;
const negative = /\b(?:not|no|never|cannot|can't|unconfirmed|nicht|kein\w*|nein|leider|vielleicht|maybe|if|falls|wenn)\b/i;
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const wochentage = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];

/** A single unquoted date is a candidate for a question, never a decision. A weekday
 * is relative to the message, not to the day a late sync happens to deliver it. */
function proposedDate(text: string, atMs: number) {
  const dates = text.toLowerCase().match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4}|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch)\b/g);
  const date = dates?.[0];
  if (!date || dates?.length !== 1 || negative.test(text)) return;
  const when = new Date(atMs);
  const idx = Math.max(weekdays.indexOf(date), wochentage.indexOf(date));
  if (idx === -1) return parseTypedDate(date, when)?.getTime();
  return new Date(when.getFullYear(), when.getMonth(), when.getDate() + (idx - when.getDay() + 7) % 7).getTime();
}

/** Only explicitly linked messages can contribute. An incoming question, a quote or
 * an acknowledgement by an agent is not evidence that the person replied. */
export function commitmentEvidence(item: BriefingItem): BriefingItem {
  if (!item.taskRowID || item.reply === "other") return item;
  const text = item.title + "\n" + (item.detail ?? "");
  if (item.quoted || containsForward(text)) return { ...item, quoted: true, reply: "ambiguous" };
  if (automatic.test(text) || item.reply === "auto") return { ...item, reply: "auto" };
  const proposal = item.dueMs ?? proposedDate(item.detail?.trim() || item.title, item.atMs);
  const out = proposal === undefined ? item : { ...item, dueMs: proposal };
  if (item.direction !== "in" || item.reply) return out;
  const body = item.detail?.trim() || item.title;
  if (positive.test(body) && !negative.test(body) && !body.includes("?")) return { ...out, reply: "answer" };
  return { ...out, reply: "ambiguous" };
}

function read(store: WorkspaceStore, taskRowID: string) {
  const b = store.blocks.get(recordID(taskRowID));
  if (!b || b.type !== TYPE || b.parent !== "w" || b.trashedAt !== undefined) return;
  const a = agreement.safeParse(b.props?.commitment);
  return a.success && a.data.taskRowID === taskRowID ? a.data : undefined;
}

function* saved(store: WorkspaceStore) {
  if (!owner(store)) return;
  for (const id of store.rootIDs(TYPE)) {
    const row = (store.blocks.get(id)?.props?.commitment as { taskRowID?: unknown } | undefined)?.taskRowID;
    if (typeof row !== "string" || id !== recordID(row)) continue;
    const a = read(store, row);
    if (a) yield a;
  }
}

function write(store: WorkspaceStore, tx: Tx, a: Agreement) {
  const id = recordID(a.taskRowID);
  const props = { commitment: a } as unknown as BlockProps;
  if (store.blocks.has(id)) tx.update(id, b => { b.props = { ...b.props, ...props }; });
  else {
    const [sk] = sortKeys(store, "w", { kind: "end" }, 1);
    tx.put({ kind: "block", data: makeBlock({ id, type: TYPE, parent: "w", sk: sk!, props, createdBy: store.userID }, store.now()) });
  }
}

function task(store: WorkspaceStore, taskRowID: string) {
  const row = store.blocks.get(taskRowID);
  const db = store.databases.get(WORKSPACE_TASKS_DATABASE_ID);
  if (!db || !row || row.parent !== "d:" + db.id || row.props?.isTemplate || isTrashed(store, taskRowID) || hiddenOnHome(store, db)) return;
  const rule = dueRule(db);
  if (!rule || rule.isDone(row)) return;
  const d = (row.values?.[rule.date.id] as { date?: { _0?: DateValue } } | undefined)?.date?._0;
  const currentMs = d && Number.isFinite(d.start) && d.end === undefined ? toMs(resolveDate(d).start) : undefined;
  return { taskRowID, title: titleOf(store, taskRowID), currentMs };
}

// A quiet check-in can settle a follow-up but cannot have shown a question.
function acknowledgements(store: WorkspaceStore, nowMs: number) {
  const received = new Map<string, number>();
  const asked = new Set<string>();
  for (const { data: d } of listRecords<RunData>(store, RUN_TYPE)) {
    const b = d.briefing;
    if (!b || d.agentID !== MAIN_AGENT_ID || d.projectID || d.external || d.status !== "done" ||
        (!isCheckIn(d) && !isConversationTurn(d)) || !Number.isFinite(b.atMs) || b.atMs > nowMs) continue;
    if (!d.quiet && Array.isArray(b.attention)) for (const id of b.attention) if (typeof id === "string") asked.add(id);
    if (Array.isArray(b.answered)) for (const id of b.answered) {
      if (typeof id === "string") received.set(id, Math.max(received.get(id) ?? -Infinity, b.atMs));
    }
  }
  const answered = (taskRowID: string, f: Follow) =>
    (received.get(derivedID("reply-received", taskRowID, String(f.dueMs))) ?? -Infinity) >= f.sinceMs;
  return { answered, asked };
}

export function followUpSince(store: WorkspaceStore, nowMs = toMs(store.now())): number | undefined {
  let earliest: number | undefined;
  let received: ReturnType<typeof acknowledgements> | undefined;
  for (const a of saved(store)) if (a.follow?.state === "waiting" && task(store, a.taskRowID)) {
    if (!(received ??= acknowledgements(store, nowMs)).answered(a.taskRowID, a.follow)) earliest = Math.min(earliest ?? Infinity, a.follow.sinceMs);
  }
  return earliest;
}

const scope = ["contactID", "projectID", "periodID"] as const;
const consistent = (items: BriefingItem[]) => scope.every(k => new Set(items.flatMap(item => item[k] ? [item[k]] : [])).size <= 1);
const fingerprint = (item: BriefingItem) => derivedID("deadline-evidence", item.id, item.href, item.revision ?? "", item.title, item.detail ?? "", String(item.atMs), String(item.dueMs), ...scope.map(k => item[k] ?? ""));

function conflict(currentMs: number, title: string, items: BriefingItem[], nowMs: number, a: Agreement, channels: Map<BriefingItem, string>): CommitmentState["conflict"] {
  const previous = a.decisions.at(-1);
  if (previous?.choice === "later" && nowMs < previous.atMs + DAY_MS) return;
  // Deferring a new proposal must not revive older, already rejected alternatives.
  const resolved = a.decisions.findLast(d => d.choice !== "later");
  const dates = items.filter(i => !i.quoted && i.reply !== "other" && i.reply !== "auto" && Number.isFinite(i.dueMs) &&
    (!resolved || i.atMs > resolved.atMs || day(i.dueMs!) === day(currentMs)));
  const alternatives = dates.filter(i => day(i.dueMs!) !== day(currentMs));
  if (!alternatives.length || !consistent(dates) || new Set(alternatives.map(i => day(i.dueMs!))).size !== 1) return;
  // Account and authorship are part of the choice, even when two accounts mirror the same message.
  const sourceKey = (i: BriefingItem) => derivedID("choice-source", channels.get(i)!, fingerprint(i), i.direction ?? "", i.reply ?? "");
  const evidence = [...new Map(dates.map(i => [sourceKey(i), i])).values()].sort((a, b) => a.atMs - b.atMs || sourceKey(a).localeCompare(sourceKey(b), "en"));
  const proposedMs = alternatives[0]!.dueMs!;
  const key = derivedID("deadline-choice", a.taskRowID, title, String(currentMs), day(currentMs), previous?.choice === "later" ? String(previous.atMs) : "", ...evidence.map(sourceKey));
  const label = (at: number) => new Date(at).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" });
  return { currentMs, proposedMs, evidence, key, question: "Keep " + label(currentMs) + " or move the deadline to " + label(proposedMs) + "?" };
}

function followUp(f: Follow, items: BriefingItem[], origins: Map<BriefingItem, string>, channels: readonly BriefingSource[], nowMs: number, title: string, quiet: boolean): CommitmentState["followUp"] {
  const result = (status: NonNullable<CommitmentState["followUp"]>["status"], reason: string) => ({ status, dueMs: f.dueMs, reason });
  if (f.state === "done") return result("done", "Follow-up ended.");
  if (f.state === "answered") return result("answered", "You confirmed a reply.");
  let uncertain = false;
  for (const i of items) {
    if (i.atMs <= f.sinceMs || i.direction === "out" || i.reply === "auto" || i.reply === "other" || i.quoted) continue;
    const ids = [[f.contact, i.contactID], [f.project, i.projectID], [f.period, i.periodID]] as const;
    if (ids.some(([known, current]) => known && current && known !== derivedID("scope", current))) continue;
    // A task comment lacks project metadata. An exact contact on this task suffices,
    // unless the project or period explicitly differs. An unaddressed task alone never suffices.
    const person = f.contact && i.contactID;
    const sameThread = !f.contact && f.thread && f.channels.includes(origins.get(i)!) &&
      channels.some(s => s.source === "mail" && channelID(s) === origins.get(i)) &&
      f.thread === derivedID("answer-thread", i.href);
    if (i.direction === "in" && i.reply === "answer" && (person || sameThread) &&
        (!f.project || i.projectID || person) && (!f.period || i.periodID)) {
      return result("answered", "A matching reply arrived. Any earlier draft is out of date.");
    }
    uncertain = true;
  }
  if (f.state === "paused") return result("paused", "Follow-up paused.");
  if (nowMs < f.dueMs || quiet) return result("waiting", "Waiting for the agreed time.");
  const covered = new Set(channels.filter(s => !s.gap && s.fromMs <= f.sinceMs && s.toMs >= nowMs).map(channelID));
  if (!covered.size || channels.some(s => s.gap || !covered.has(channelID(s))) || f.channels.some(id => !covered.has(id))) {
    return result("unknown", "Reply status unknown. A channel or part of the waiting period is unavailable.");
  }
  if (uncertain || (!f.contact && !f.thread)) return result("unknown", "Reply status unknown. Check the person and topic.");
  if (f.discardedAtDueMs === f.dueMs) return result("due", "Draft discarded. Do not prepare another draft for this reminder.");
  return { ...result("due", "No matching reply in the checked channels."), draft: "Hi, do you have an update on “" + title.slice(0, 160) + "”?" };
}

/** A read-only view, also safe in the check-in. Deleted tasks and identities other than
 * the workspace owner are deliberately absent. */
export function commitmentStates(store: WorkspaceStore, sources: readonly BriefingSource[], nowMs: number): CommitmentState[] {
  if (!owner(store)) return [];
  const c = getRecord<ScheduleData>(store, SCHEDULE_TYPE, CHECK_IN_ID)?.data;
  const quiet = !inHours(c?.checkIn ?? CHECK_IN_DEFAULT, nowMs, c?.timeZone);
  const channels = sources.filter(isChannel);
  const groups = new Map<string, BriefingItem[]>();
  const origins = new Map<BriefingItem, string>();
  for (const s of channels) {
    const channel = channelID(s);
    for (const item of s.items) {
      if (!item.taskRowID || item.atMs > nowMs || item.atMs < s.fromMs || item.atMs > s.toMs) continue;
      const list = groups.get(item.taskRowID) ?? [];
      const evidence = commitmentEvidence({ ...item });
      origins.set(evidence, channel);
      list.push(evidence);
      groups.set(item.taskRowID, list);
    }
  }
  for (const a of saved(store)) if (a.follow && !groups.has(a.taskRowID)) groups.set(a.taskRowID, []);
  const out: CommitmentState[] = [];
  let received: ReturnType<typeof acknowledgements> | undefined;
  for (const [taskRowID, items] of groups) {
    const row = task(store, taskRowID);
    if (!row) continue;
    const a = read(store, taskRowID) ?? { v: 1, taskRowID, decisions: [] };
    const state: CommitmentState = { taskRowID, title: row.title };
    const q = row.currentMs === undefined ? undefined : conflict(row.currentMs, row.title, items, nowMs, a, origins);
    if (q) state.conflict = (received ??= acknowledgements(store, nowMs)).asked.has(q.key) ?
      { ...q, asked: true, question: "Already asked. Awaiting a choice between " + day(q.currentMs) + " and " + day(q.proposedMs) + "." } : q;
    const f = a.follow && ((received ??= acknowledgements(store, nowMs)).answered(taskRowID, a.follow)
      ? { status: "answered" as const, dueMs: a.follow.dueMs, reason: "A matching reply arrived. Any earlier draft is out of date." }
      : followUp(a.follow, items, origins, channels, nowMs, row.title, quiet));
    if (f && a.follow) {
      state.followUp = f.status === "due"
        ? { ...f, key: derivedID("follow-cycle", taskRowID, String(a.follow.sinceMs), String(f.dueMs), row.title, ...[...new Set(channels.map(channelID))].sort()) }
        : f;
    }
    if (q || f) out.push(state);
  }
  return out;
}

/** Host calls this only after the user chose an action. Recheck the live task and evidence.
 * Saving a draft or opening an app can never start another waiting period. */
export function changeCommitment(store: WorkspaceStore, sources: readonly BriefingSource[], nowMs: number, action: CommitmentAction): void {
  const { taskRowID, runID } = action;
  if (!owner(store) || !task(store, taskRowID)) throw new Error("Choose an open task in this workspace.");
  const existing = read(store, taskRowID);
  if (!existing && store.blocks.has(recordID(taskRowID))) throw new Error("This follow-up needs a newer app.");
  const a: Agreement = existing ?? { v: 1, taskRowID, decisions: [] };
  const origin = runID ? { runID } : {};
  const save = (tx: Tx) => write(store, tx, a);
  const move = (expectedDay: string, day: string) => store.atomic("Save deadline decision", () => {
    const changed = confirmDeadline(store, { taskRowID, expectedDay, day, ...origin });
    if (!changed.changed) throw new Error("The deadline changed. Check the task and try again.");
    store.transact("Save decision", save);
  });
  const current = commitmentStates(store, sources, nowMs).find(s => s.taskRowID === taskRowID);
  if (action.op === "resolve") {
    const q = current?.conflict;
    if (!q || action.key !== q.key) throw new Error("The dates or sources changed. Review the current choices.");
    const before = day(q.currentMs), after = action.choice === "accept" ? day(q.proposedMs) : before;
    a.decisions.push({ key: q.key, choice: action.choice, atMs: nowMs, before, after, evidence: q.evidence.map(fingerprint), ...origin });
    if (after !== before) return move(before, after);
  } else if (action.op === "undo") {
    const last = a.decisions.pop();
    if (!last || calendarDayStart(last.before) === undefined) throw new Error("No saved deadline decision to undo.");
    if (last.before !== last.after) return move(last.after, last.before);
  } else if (action.op === "follow") {
    if (a.follow) throw new Error("This task already has a follow-up. Review it before changing the waiting period.");
    const channels = sources.filter(isChannel);
    const items = channels.flatMap(s => s.items.map(commitmentEvidence).filter(i => i.taskRowID === taskRowID && !i.quoted && i.reply !== "other" &&
      i.reply !== "auto" && i.atMs >= s.fromMs && i.atMs <= s.toMs && i.atMs <= nowMs));
    if (!items.length || !consistent(items)) throw new Error("Link the task to one person and topic first.");
    const contact = items.find(i => i.contactID)?.contactID, project = items.find(i => i.projectID)?.projectID, period = items.find(i => i.periodID)?.periodID;
    const threads = [...new Set(items.filter(i => i.href.startsWith("based://mail/")).map(i => i.href))];
    a.follow = {
      sinceMs: nowMs, dueMs: action.dueMs, state: "waiting", channels: [...new Set(channels.map(channelID))], ...origin,
      ...(!contact && threads.length === 1 ? { thread: derivedID("answer-thread", threads[0]!) } : {}),
      ...(contact ? { contact: derivedID("scope", contact) } : {}), ...(project ? { project: derivedID("scope", project) } : {}),
      ...(period ? { period: derivedID("scope", period) } : {}),
    };
  } else {
    const f = a.follow;
    if (!f || f.state === "done" || f.state === "answered") throw new Error("No active follow-up for this task.");
    if (action.op === "discard") {
      const currentDraft = current?.followUp;
      if (!currentDraft?.draft || currentDraft.key !== action.key) throw new Error("Review the current draft before discarding it.");
      f.discardedAtDueMs = f.dueMs;
    } else if (action.op === "confirm_sent") {
      // Only a deliberate confirmation of this cycle, never a draft, app launch or retry.
      if (current?.followUp?.status !== "due" || current.followUp.key !== action.key ||
          !Number.isSafeInteger(action.sentMs) || action.sentMs < f.dueMs || action.sentMs > nowMs) {
        throw new Error("Review the current follow-up and confirm when you sent the message.");
      }
      (f.confirmations ??= []).push({ sinceMs: f.sinceMs, dueMs: f.dueMs, sentMs: action.sentMs, ...origin });
      delete f.discardedAtDueMs;
      f.sinceMs = action.sentMs;
      f.dueMs = action.dueMs;
      f.channels = [...new Set(sources.filter(isChannel).map(channelID))];
    } else if (action.op === "snooze") {
      if (current?.followUp?.status === "answered") throw new Error("A reply has already arrived.");
      f.dueMs = action.dueMs;
      delete f.discardedAtDueMs;
      f.state = "waiting";
    } else f.state = action.op === "pause" ? "paused" : action.op;
  }
  if ("dueMs" in action && (!Number.isSafeInteger(action.dueMs) || action.dueMs <= nowMs || !Number.isFinite(new Date(action.dueMs).getTime()))) {
    throw new Error("Choose a future time for this follow-up.");
  }
  store.transact("Update follow-up or deadline decision", save);
}

export function commitmentLines(states: readonly CommitmentState[]): string[] {
  return states.flatMap(s => {
    const lines: string[] = [];
    const prefix = "- " + JSON.stringify(s.title.slice(0, 160)) + " (row id: " + s.taskRowID + ") ";
    const q = s.conflict, f = s.followUp;
    if (q) lines.push(prefix + q.question + (q.asked ? " Do not repeat this question." : " Keep, accept, separate cases or ask later.") + " Choice key " + q.key + ". Evidence " +
      JSON.stringify(q.evidence.map(i => ({ href: i.href, at: i.atMs, day: day(i.dueMs!), contact: i.contactID, project: i.projectID, period: i.periodID, direction: i.direction, evidence: i.reply === "answer" ? "confirmation by sender" : "proposal only" }))));
    if (f?.status === "due" || f?.status === "unknown") lines.push(prefix + f.reason + (f.draft ? " Unsent draft " + JSON.stringify(f.draft) : "") + (f.key ? " Follow-up key " + f.key + "." : ""));
    return lines;
  });
}
