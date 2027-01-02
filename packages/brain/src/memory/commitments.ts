// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { calendarDayStart, derivedID, valueCase, WORKSPACE_TASKS_DATABASE_ID, type WorkspaceStore } from "@based/core";
import { CHECK_IN_DEFAULT, CHECK_IN_ID, inHours, isCheckIn } from "../agents/checkIn.js";
import { isConversationTurn } from "../agents/conversation.js";
import { getRecord, listRecords, MAIN_AGENT_ID, RUN_TYPE, SCHEDULE_TYPE, toMs, type RunData, type ScheduleData } from "../agents/records.js";
import { allPeople } from "../crm/customers.js";
import { resolveProjectLinks } from "../domain/projects.js";
import { confirmDeadline } from "../home/confirmDeadline.js";
import type { BriefingItem, BriefingSource } from "../home/sourceState.js";
import { commitmentEvidence } from "./commitmentEvidence.js";
import {
  hasAgreementRecord, openTask, ownsWorkspace, readAgreement, savedAgreements, writeAgreement, type Agreement, type Decision, type Follow, type OpenTask,
} from "./commitmentRecord.js";
import { channelID, consistent, day, fingerprint, isChannel, scopeIDs, taskIDs, unclear } from "./commitmentScope.js";
import { changeFollow, followUpState, REPLY_ARRIVED, startFollow, type FollowAction, type FollowUpState } from "./followUp.js";

export { commitmentEvidence };
const DAY_MS = 86_400_000;

export type CommitmentAction = ({ taskRowID: string; runID?: string } & (
  /** day picks one of several proposed dates. */
  | { op: "resolve"; choice: "accept" | "keep" | "separate" | "later"; key: string; day?: string }
  | { op: "undo" }
)) | FollowAction;

export interface DeadlineConflict {
  currentMs: number;
  /** The earliest proposal. */
  proposedMs: number;
  /** All proposed dates when the messages name more than one. */
  proposals?: number[];
  question: string;
  evidence: BriefingItem[];
  key: string;
  asked?: true;
  /** A message could also belong to another person, project or task. */
  unclear?: true;
  previous?: Pick<Decision, "choice" | "atMs" | "before" | "after">;
  /** Names of the linked people by record ID. Two people can share a name. */
  people?: Record<string, string>;
}
export interface CommitmentState {
  taskRowID: string;
  title: string;
  conflict?: DeadlineConflict;
  followUp?: FollowUpState;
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
  for (const a of savedAgreements(store)) if (a.follow?.state === "waiting" && openTask(store, a.taskRowID)) {
    if (!(received ??= acknowledgements(store, nowMs)).answered(a.taskRowID, a.follow)) earliest = Math.min(earliest ?? Infinity, a.follow.sinceMs);
  }
  return earliest;
}

/** A follow-up that still waits for a reply. Contact, purpose, source and draft stay out on purpose. */
export interface FollowReminder { taskRowID: string; title: string; dueMs: number; /** Due now, outside the quiet hours. */ due: boolean }

const isQuiet = (store: WorkspaceStore, nowMs: number): boolean => {
  const c = getRecord<ScheduleData>(store, SCHEDULE_TYPE, CHECK_IN_ID)?.data;
  return !inHours(c?.checkIn ?? CHECK_IN_DEFAULT, nowMs, c?.timeZone);
};

/** Read from workspace records only, without mail or chat. Undefined for everyone but the owner, who cannot tell what ended. */
export function followReminders(store: WorkspaceStore, nowMs: number): FollowReminder[] | undefined {
  if (!ownsWorkspace(store)) return undefined;
  const quiet = isQuiet(store, nowMs);
  let received: ReturnType<typeof acknowledgements> | undefined;
  const reminders = [...savedAgreements(store)].flatMap(({ taskRowID, follow: f }): FollowReminder[] => {
    const row = f?.state === "waiting" ? openTask(store, taskRowID) : undefined;
    if (!f || !row || (received ??= acknowledgements(store, nowMs)).answered(taskRowID, f)) return [];
    return [{ taskRowID, title: row.title, dueMs: f.dueMs, due: f.dueMs <= nowMs && !quiet }];
  });
  return reminders.sort((a, b) => a.dueMs - b.dueMs || (a.taskRowID < b.taskRowID ? -1 : 1));
}

interface Collected { groups: Map<string, BriefingItem[]>; origins: Map<BriefingItem, string>; loose: BriefingItem[] }

/** A message linked to several tasks is checked against each of them and stays marked as ambiguous. */
function collect(channels: readonly BriefingSource[], nowMs: number): Collected {
  const groups = new Map<string, BriefingItem[]>(), origins = new Map<BriefingItem, string>(), loose: BriefingItem[] = [];
  for (const s of channels) for (const item of s.items) {
    if (item.atMs > nowMs || item.atMs < s.fromMs || item.atMs > s.toMs) continue;
    const ids = taskIDs(item);
    if (!ids.length && item.direction === "in") loose.push(item);
    for (const taskRowID of ids) {
      const evidence: BriefingItem = { ...commitmentEvidence(item), taskRowID };
      origins.set(evidence, channelID(s));
      const list = groups.get(taskRowID);
      if (list) list.push(evidence);
      else groups.set(taskRowID, [evidence]);
    }
  }
  return { groups, origins, loose };
}

interface Case { row: OpenTask; items: BriefingItem[]; agreement: Agreement }

function projectOfTask(store: WorkspaceStore, taskRowID: string): string | undefined {
  const row = store.blocks.get(taskRowID), db = store.databases.get(WORKSPACE_TASKS_DATABASE_ID);
  if (!row || !db) return;
  const links = resolveProjectLinks(store);
  for (const p of db.properties) {
    const v = p.type === "select" ? valueCase(row.values?.[p.id]) : undefined;
    const id = v?.[0] === "select" && typeof v[1] === "string" ? links.projectOf(db.id, v[1]) : undefined;
    if (id) return id;
  }
  return undefined;
}

/** True when a proposal names several records, or a project other than the one the task belongs to. */
function isUnclear(store: WorkspaceStore, taskRowID: string, alternatives: readonly BriefingItem[]): boolean {
  if (alternatives.some(unclear)) return true;
  const projects = alternatives.flatMap(i => scopeIDs(i, "projectID"));
  const own = projects.length ? projectOfTask(store, taskRowID) : undefined;
  return !!own && projects.some(id => id !== own);
}

/** A message with several possible tasks is settled once one of them took its date or was deferred. */
function settledElsewhere(store: WorkspaceStore, item: BriefingItem, taskRowID: string, nowMs: number): boolean {
  const others = (item.candidates?.taskRowID ?? []).filter(id => id !== taskRowID);
  if (!others.length || item.dueMs === undefined) return false;
  const id = fingerprint(item), proposed = day(item.dueMs);
  return others.some(other => readAgreement(store, other)?.decisions.some(d => d.evidence.includes(id) &&
    ((d.choice === "accept" && d.after === proposed) || (d.choice === "later" && nowMs < d.atMs + DAY_MS))));
}

const label = (at: number) => new Date(at).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" });

function peopleNames(store: WorkspaceStore, items: readonly BriefingItem[]): Record<string, string> {
  const ids = new Set(items.flatMap(i => scopeIDs(i, "contactID")));
  return ids.size ? Object.fromEntries(allPeople(store).filter(p => ids.has(p.id)).map(p => [p.id, p.name])) : {};
}

function conflictOf(store: WorkspaceStore, { row, items, agreement: a }: Case, currentMs: number, origins: ReadonlyMap<BriefingItem, string>, nowMs: number): DeadlineConflict | undefined {
  const last = a.decisions.at(-1);
  if (last?.choice === "later" && nowMs < last.atMs + DAY_MS) return;
  // Deferring a new proposal must not revive older, already rejected alternatives.
  const resolved = a.decisions.findLast(d => d.choice !== "later");
  const today = day(currentMs);
  const dates = items.filter(i => !i.quoted && i.reply !== "other" && i.reply !== "auto" && Number.isFinite(i.dueMs) &&
    (!resolved || i.atMs > resolved.atMs || day(i.dueMs!) === today) && !settledElsewhere(store, i, row.taskRowID, nowMs));
  const alternatives = dates.filter(i => day(i.dueMs!) !== today);
  if (!alternatives.length || !consistent(dates)) return;
  // Account and authorship are part of the choice, even when two accounts mirror the same message.
  const sourceKey = (i: BriefingItem) => derivedID("choice-source", origins.get(i)!, fingerprint(i), i.direction ?? "", i.reply ?? "");
  const evidence = [...new Map(dates.map(i => [sourceKey(i), i])).values()].sort((x, y) => x.atMs - y.atMs || sourceKey(x).localeCompare(sourceKey(y), "en"));
  // The latest message does not win. Several proposed days stay side by side until the user picks one.
  const proposals = [...new Map(alternatives.map(i => i.dueMs!).sort((x, y) => y - x).map(ms => [day(ms), ms])).values()].sort((x, y) => x - y);
  const key = derivedID("deadline-choice", row.taskRowID, row.title, String(currentMs), today, last?.choice === "later" ? String(last.atMs) : "", ...evidence.map(sourceKey));
  const names = peopleNames(store, evidence);
  const doubt = isUnclear(store, row.taskRowID, alternatives);
  return {
    currentMs, proposedMs: proposals[0]!, evidence, key,
    question: (doubt ? "A linked message could also belong to another person, project or task. " : "") +
      "Keep " + label(currentMs) + " or move the deadline to " + proposals.map(label).join(" or ") + "?",
    ...(proposals.length > 1 ? { proposals } : {}), ...(doubt ? { unclear: true as const } : {}),
    ...(resolved ? { previous: { choice: resolved.choice, atMs: resolved.atMs, before: resolved.before, after: resolved.after } } : {}),
    ...(Object.keys(names).length ? { people: names } : {}),
  };
}

/** Exactly one question per ambiguous message, even if it is linked to several tasks. */
function conflicts(store: WorkspaceStore, cases: readonly Case[], origins: ReadonlyMap<BriefingItem, string>, nowMs: number): Map<string, DeadlineConflict> {
  const found = new Map<string, DeadlineConflict>(), raised = new Set<string>();
  for (const c of [...cases].sort((x, y) => x.row.taskRowID < y.row.taskRowID ? -1 : 1)) {
    const { currentMs, taskRowID } = c.row;
    const q = currentMs === undefined ? undefined : conflictOf(store, c, currentMs, origins, nowMs);
    if (!q) continue;
    const proposed = q.evidence.filter(i => day(i.dueMs!) !== day(q.currentMs)).map(fingerprint);
    if (proposed.some(id => raised.has(id))) continue;
    for (const id of proposed) raised.add(id);
    found.set(taskRowID, q);
  }
  return found;
}

const awaiting = (q: DeadlineConflict): DeadlineConflict => ({
  ...q, asked: true,
  question: "Already asked. Awaiting a choice between " + [q.currentMs, ...(q.proposals ?? [q.proposedMs])].map(day).join(" and ") + ".",
});

/** A read-only view, also safe in the check-in. Deleted tasks and identities other than
 * the workspace owner are deliberately absent. */
export function commitmentStates(store: WorkspaceStore, sources: readonly BriefingSource[], nowMs: number): CommitmentState[] {
  if (!ownsWorkspace(store)) return [];
  const quiet = isQuiet(store, nowMs);
  const channels = sources.filter(isChannel);
  const { groups, origins, loose } = collect(channels, nowMs);
  for (const a of savedAgreements(store)) if (a.follow && !groups.has(a.taskRowID)) groups.set(a.taskRowID, []);
  const cases = [...groups].flatMap(([taskRowID, items]): Case[] => {
    const row = openTask(store, taskRowID);
    return row ? [{ row, items, agreement: readAgreement(store, taskRowID) ?? { v: 1, taskRowID, decisions: [] } }] : [];
  });
  const questions = conflicts(store, cases, origins, nowMs);
  let known: ReturnType<typeof acknowledgements> | undefined;
  const receipts = () => (known ??= acknowledgements(store, nowMs));
  return cases.flatMap(({ row, items, agreement: { follow } }): CommitmentState[] => {
    const q = questions.get(row.taskRowID);
    const f: FollowUpState | undefined = follow && (receipts().answered(row.taskRowID, follow)
      ? { status: "answered", dueMs: follow.dueMs, reason: REPLY_ARRIVED }
      : followUpState({ store, follow, row, items, loose, origins, channels, nowMs, quiet }));
    if (!q && !f) return [];
    return [{
      taskRowID: row.taskRowID, title: row.title,
      ...(q ? { conflict: receipts().asked.has(q.key) ? awaiting(q) : q } : {}), ...(f ? { followUp: f } : {}),
    }];
  });
}

/** The day the task gets. Several proposals need an explicit day, never the latest message. */
function chosenDay(q: DeadlineConflict, action: Extract<CommitmentAction, { op: "resolve" }>): string {
  if (action.choice !== "accept") return day(q.currentMs);
  const options = (q.proposals ?? [q.proposedMs]).map(day);
  const chosen = action.day ?? (options.length === 1 ? options[0] : undefined);
  if (!chosen || !options.includes(chosen)) throw new Error("Choose one of the proposed dates: " + options.join(", ") + ".");
  return chosen;
}

/** Host calls this only after the user chose an action. Recheck the live task and evidence.
 * Saving a draft or opening an app can never start another waiting period. */
export function changeCommitment(store: WorkspaceStore, sources: readonly BriefingSource[], nowMs: number, action: CommitmentAction): void {
  const { taskRowID, runID } = action;
  if (!ownsWorkspace(store) || !openTask(store, taskRowID)) throw new Error("Choose an open task in this workspace.");
  const existing = readAgreement(store, taskRowID);
  if (!existing && hasAgreementRecord(store, taskRowID)) throw new Error("This follow-up needs a newer app.");
  const a: Agreement = existing ?? { v: 1, taskRowID, decisions: [] };
  const origin = runID ? { runID } : {};
  const save = (next: Agreement): void => { store.transact("Update follow-up or deadline decision", tx => writeAgreement(store, tx, next)); };
  const move = (expectedDay: string, to: string, next: Agreement): void => {
    store.atomic("Save deadline decision", () => {
      const changed = confirmDeadline(store, { taskRowID, expectedDay, day: to, ...origin });
      if (!changed.changed) throw new Error("The deadline changed. Check the task and try again.");
      store.transact("Save decision", tx => writeAgreement(store, tx, next));
    });
  };
  const current = commitmentStates(store, sources, nowMs).find(s => s.taskRowID === taskRowID);
  if (action.op === "resolve") {
    const q = current?.conflict;
    if (!q || action.key !== q.key) throw new Error("The dates or sources changed. Review the current choices.");
    const before = day(q.currentMs), after = chosenDay(q, action);
    const choice: Decision = { key: q.key, choice: action.choice, atMs: nowMs, before, after, evidence: q.evidence.map(fingerprint), ...origin };
    const next: Agreement = { ...a, decisions: [...a.decisions, choice] };
    return after === before ? save(next) : move(before, after, next);
  }
  if (action.op === "undo") {
    const last = a.decisions.at(-1);
    if (!last || calendarDayStart(last.before) === undefined) throw new Error("No saved deadline decision to undo.");
    const next: Agreement = { ...a, decisions: a.decisions.slice(0, -1) };
    return last.before === last.after ? save(next) : move(last.after, last.before, next);
  }
  const next = action.op === "follow" ? begin(store, sources, nowMs, action, a, current) : proceed(store, sources, nowMs, action, a, current);
  if ("dueMs" in action && (!Number.isSafeInteger(action.dueMs) || action.dueMs <= nowMs || !Number.isFinite(new Date(action.dueMs).getTime()))) {
    throw new Error("Choose a future time for this follow-up.");
  }
  save({ ...a, follow: next });
}

function begin(store: WorkspaceStore, sources: readonly BriefingSource[], nowMs: number, action: Extract<FollowAction, { op: "follow" }>, a: Agreement, current: CommitmentState | undefined): Follow {
  const status = current?.followUp?.status;
  if (a.follow && status !== "done" && status !== "answered") throw new Error("This task already has a follow-up. Review it before changing the waiting period.");
  return startFollow({ store, sources, nowMs, action, previous: a.follow });
}

function proceed(store: WorkspaceStore, sources: readonly BriefingSource[], nowMs: number, action: Exclude<FollowAction, { op: "follow" }>, a: Agreement, current: CommitmentState | undefined): Follow {
  if (!a.follow || a.follow.state === "done" || a.follow.state === "answered") throw new Error("No active follow-up for this task.");
  return changeFollow({ store, sources, nowMs, action, follow: a.follow, current: current?.followUp });
}

function conflictLine(q: DeadlineConflict): string {
  const evidence = q.evidence.map(i => ({
    href: i.href, at: i.atMs, day: day(i.dueMs!), contact: i.contactID, project: i.projectID, period: i.periodID, direction: i.direction,
    contacts: i.candidates?.contactID, projects: i.candidates?.projectID, tasks: i.candidates?.taskRowID,
    evidence: i.reply === "answer" ? "confirmation by sender" : "proposal only",
  }));
  return q.question + (q.asked ? " Do not repeat this question." : " Keep, accept, separate cases or ask later.") +
    (q.proposals ? " To accept, pass the chosen day: " + q.proposals.map(day).join(", ") + "." : "") +
    (q.unclear ? " Mark this date as unconfirmed in every answer until the user decides." : "") +
    (q.previous ? " Previous decision " + JSON.stringify(q.previous) + "." : "") +
    (q.people ? " People " + JSON.stringify(q.people) + "." : "") +
    " Choice key " + q.key + ". Evidence " + JSON.stringify(evidence);
}

function followLine(f: FollowUpState): string {
  const { contact, deal, purpose, channel, source } = f;
  const details = { contact, deal, purpose, channel, source };
  return f.reason + (Object.values(details).some(value => value !== undefined) ? " Details " + JSON.stringify(details) + "." : "") +
    (f.draft ? " Unsent draft " + JSON.stringify(f.draft) : "") + (f.key ? " Follow-up key " + f.key + "." : "") +
    (f.review ? " Possible replies " + JSON.stringify(f.review.evidence.map(i => i.href)) + ". Ask whether one of them is the reply. Review key " + f.review.key + "." : "");
}

const linePrefix = (s: { title: string; taskRowID: string }): string => "- " + JSON.stringify(s.title.slice(0, 160)) + " (row id: " + s.taskRowID + ") ";

/** For readers without mail and chat: that a follow-up is due, but nothing about the contact, purpose or draft. */
export const reminderLines = (reminders: readonly FollowReminder[]): string[] =>
  reminders.map(r => linePrefix(r) + "Follow-up due. Reply status unknown, because mail and chat were not checked here.");

export function commitmentLines(states: readonly CommitmentState[]): string[] {
  return states.flatMap(s => {
    const prefix = linePrefix(s);
    const q = s.conflict, f = s.followUp;
    return [
      ...(q ? [prefix + conflictLine(q)] : []),
      ...(f?.status === "due" || f?.status === "unknown" ? [prefix + followLine(f)] : []),
      ...(f?.outdatedDraft ? [prefix + "A reply arrived. The edited draft is out of date. Do not send it."] : []),
    ];
  });
}
