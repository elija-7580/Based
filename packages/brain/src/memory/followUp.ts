// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID, titleOf, type Block, type WorkspaceStore } from "@based/core";
import { allPeople, dateMs, isRow, listPipelines, P, PEOPLE_DB_ID, related, textOf, type PersonItem } from "../crm/customers.js";
import type { BriefingItem, BriefingSource } from "../home/sourceState.js";
import { classifyMessage, commitmentEvidence } from "./commitmentEvidence.js";
import type { Follow, OpenTask } from "./commitmentRecord.js";
import { channelID, common, consistent, isChannel, messageKey, scopeID, scopeIDs, taskIDs, threadID, unclear, type ScopeKey } from "./commitmentScope.js";

export const FOLLOW_CHANNELS = ["mail", "chat", "other"] as const;
export const FOLLOW_LIMITS = { purpose: 200, template: 2000, draft: 4000 } as const;
export const REPLY_ARRIVED = "A matching reply arrived. Any earlier draft is out of date.";
const IGNORED_LIMIT = 50;
const TITLE_LIMIT = 160;
const MAIL_LINK = "based://mail/";
/** What a draft or a confirmation refers to, besides its text and the checked channels. */
const CONTEXT = ["channel", "deal", "contact", "origin", "thread", "project", "period", "purpose"] as const;

/** What the user wants to say, to whom and where. An empty text clears a field. */
export interface FollowDetails { purpose?: string; dealID?: string; template?: string; channel?: string }

export type FollowAction = { taskRowID: string; runID?: string } & (
  | ({ op: "follow"; dueMs: number; contactID?: string; source?: string } & FollowDetails)
  | { op: "snooze"; dueMs: number }
  | { op: "discard"; key: string }
  | { op: "not_reply"; key: string }
  | { op: "edit"; key: string; text: string }
  | { op: "confirm_sent"; key: string; dueMs: number; sentMs: number }
  | ({ op: "details" } & FollowDetails)
  | { op: "pause" | "answered" | "done" }
);

export interface FollowDeal { id: string; title: string; next?: string; nextMs?: number }
interface FollowView { purpose?: string; channel?: string; contact?: { id: string; name: string }; deal?: FollowDeal; source?: string }
export interface FollowUpState extends FollowView {
  status: Follow["state"] | "due" | "unknown";
  dueMs: number;
  reason: string;
  key?: string;
  draft?: string;
  /** Messages which may be the reply. Only the user can rule them out. */
  review?: { key: string; evidence: BriefingItem[] };
  /** The user edited a draft before the reply arrived. */
  outdatedDraft?: true;
}

export interface FollowInput {
  store: WorkspaceStore;
  follow: Follow;
  row: OpenTask;
  items: readonly BriefingItem[];
  /** Received messages without a task. They can raise a doubt, but never settle a follow-up. */
  loose: readonly BriefingItem[];
  origins: ReadonlyMap<BriefingItem, string>;
  channels: readonly BriefingSource[];
  nowMs: number;
  quiet: boolean;
}

type Verdict = "none" | "auto" | "other" | "uncertain" | "answer";

function differs(item: BriefingItem, key: ScopeKey, agreed: string | undefined): boolean {
  const ids = scopeIDs(item, key);
  return !!agreed && ids.length > 0 && !ids.some(id => scopeID(id) === agreed);
}

function inThread(o: FollowInput, item: BriefingItem): boolean {
  const f = o.follow, origin = o.origins.get(item);
  return !f.contact && !!f.thread && origin !== undefined && f.channels.includes(origin) &&
    o.channels.some(s => s.source === "mail" && channelID(s) === origin) && f.thread === threadID(item.href);
}

function verdictOf(o: FollowInput, i: BriefingItem): Verdict {
  const f = o.follow;
  if (i.atMs <= f.sinceMs || i.direction === "out" || f.ignored?.includes(messageKey(i)) || differs(i, "contactID", f.contact)) return "none";
  if (i.reply === "other" || differs(i, "projectID", f.project) || differs(i, "periodID", f.period)) return "other";
  if (i.reply === "auto") return "auto";
  if (i.quoted) return i.direction === "in" ? "uncertain" : "none";
  // A task comment lacks project metadata. An exact contact on this task suffices,
  // unless the project or period explicitly differs. An unaddressed task alone never suffices.
  const person = !!f.contact && !!i.contactID;
  const matches = i.direction === "in" && i.reply === "answer" && !unclear(i) && (person || inThread(o, i)) &&
    (!f.project || !!i.projectID || person) && (!f.period || !!i.periodID);
  return matches ? "answer" : "uncertain";
}

function verdicts(o: FollowInput): { item: BriefingItem; verdict: Verdict }[] {
  const { contact, sinceMs } = o.follow;
  const linked = o.items.map(item => ({ item, verdict: verdictOf(o, item) }));
  if (!contact) return linked;
  // The person may have written without a link to this task. That is a reason to look, not an answer.
  const loose = o.loose.filter(i => i.atMs > sinceMs && scopeIDs(i, "contactID").some(id => scopeID(id) === contact)).map(raw => {
    const item = classifyMessage(raw), verdict = verdictOf(o, item);
    return { item, verdict: verdict === "answer" ? "uncertain" as const : verdict };
  });
  return [...linked, ...loose];
}

function editedDraft(f: Follow): string | undefined {
  const d = f.draft;
  return d && d.sinceMs === f.sinceMs ? d.text : undefined;
}

function draftText(f: Follow, title: string): string {
  const edited = editedDraft(f);
  if (edited !== undefined) return edited;
  const about = (f.purpose || title).slice(0, TITLE_LIMIT);
  if (!f.template) return "Hi, do you have an update on “" + about + "”?";
  return f.template.replace(/\{(task|purpose)\}/g, (_match, name: string) => name === "task" ? title.slice(0, TITLE_LIMIT) : about);
}

/** Confirming, editing or discarding always refers to the text, recipient, deal and channels the user has seen. */
function cycleKey(o: FollowInput, text: string): string {
  const { follow: f, row } = o;
  const own = f.purpose || f.template || editedDraft(f) !== undefined;
  const context = derivedID("follow-context", ...CONTEXT.flatMap(name => [name, f[name] ?? ""]));
  return derivedID("follow-cycle", row.taskRowID, String(f.sinceMs), String(f.dueMs), row.title, context,
    ...[...new Set(o.channels.map(channelID))].sort(), ...(own ? [derivedID("follow-draft", text)] : []));
}

function liveDeal(store: WorkspaceStore, dealID: string): Block | undefined {
  const row = store.blocks.get(dealID);
  return isRow(row) && listPipelines(store).some(p => row.parent === "d:" + p.id) ? row : undefined;
}

const personOf = (store: WorkspaceStore, contact: string | undefined): PersonItem | undefined =>
  contact ? allPeople(store).find(p => scopeID(p.id) === contact) : undefined;

/** A deal without a linked record fits everyone. Otherwise it must name the contact or their company. */
function dealFits(deal: Block, contact: string | undefined, person: PersonItem | undefined): boolean {
  const records = related(deal, P.record);
  return !contact || !records.length || records.some(id => id === person?.companyID || scopeID(id) === contact);
}

/** An older record without `crm` may name a person the CRM never had. It only counts as removed while that person is in the Trash. */
function personGone(store: WorkspaceStore, f: Follow, person: PersonItem | undefined): boolean {
  if (person) return person.archived;
  return !!f.contact && (!!f.crm || store.children("d:" + PEOPLE_DB_ID).some(id => scopeID(id) === f.contact));
}

interface LinkedRecords { person?: PersonItem; deal?: Block; /** Why nothing may be prepared or confirmed anymore. */ problem?: string }

/** The records this follow-up points to, as they are now. A withdrawn person takes the deal along. */
function linkedRecords(store: WorkspaceStore, f: Follow): LinkedRecords {
  const person = personOf(store, f.contact);
  if (personGone(store, f, person)) {
    return { problem: "Reply status unknown. The linked person was archived or removed. End this follow-up and start it with another person." };
  }
  const found = person ? { person } : {};
  if (!f.deal) return found;
  const deal = liveDeal(store, f.deal);
  if (deal && dealFits(deal, f.contact, person)) return { ...found, deal };
  return { ...found, problem: "Reply status unknown. The linked deal is gone or belongs to someone else. Choose another deal or clear it." };
}

function dealView(store: WorkspaceStore, row: Block): FollowDeal {
  const next = textOf(row, P.next), nextMs = dateMs(row, P.nextDate);
  return { id: row.id, title: titleOf(store, row.id), ...(next ? { next } : {}), ...(nextMs === undefined ? {} : { nextMs }) };
}

/** Names and links come from the live records and readable sources, so a withdrawn source disappears here too. */
function followView({ store, follow: f, items }: FollowInput, { person, deal }: LinkedRecords): FollowView {
  const source = f.origin ? items.find(i => threadID(i.href) === f.origin)?.href : undefined;
  return {
    ...(f.purpose ? { purpose: f.purpose } : {}), ...(f.channel ? { channel: f.channel } : {}),
    ...(person ? { contact: { id: person.id, name: person.name } } : {}), ...(deal ? { deal: dealView(store, deal) } : {}), ...(source ? { source } : {}),
  };
}

function isCovered(o: FollowInput): boolean {
  const covered = new Set(o.channels.filter(s => !s.gap && s.fromMs <= o.follow.sinceMs && s.toMs >= o.nowMs).map(channelID));
  return covered.size > 0 && o.channels.every(s => !s.gap && covered.has(channelID(s))) && o.follow.channels.every(id => covered.has(id));
}

function reviewOf(o: FollowInput, doubtful: readonly BriefingItem[]): Pick<FollowUpState, "review"> {
  if (!doubtful.length) return {};
  const byKey = new Map(doubtful.map(i => [messageKey(i), i]));
  return { review: {
    key: derivedID("follow-review", o.row.taskRowID, String(o.follow.sinceMs), ...[...byKey.keys()].sort()),
    evidence: [...byKey.values()].sort((a, b) => a.atMs - b.atMs),
  } };
}

export function followUpState(o: FollowInput): FollowUpState {
  const { follow: f, nowMs } = o;
  const result = (status: FollowUpState["status"], reason: string): FollowUpState => ({ status, dueMs: f.dueMs, reason });
  if (f.state === "done") return result("done", "Follow-up ended.");
  if (f.state === "answered") return result("answered", "You confirmed a reply.");
  const seen = verdicts(o);
  const has = (verdict: Verdict) => seen.some(s => s.verdict === verdict);
  if (has("answer")) return { ...result("answered", REPLY_ARRIVED), ...(editedDraft(f) === undefined ? {} : { outdatedDraft: true as const }) };
  const records = linkedRecords(o.store, f), view = followView(o, records);
  if (f.state === "paused") return { ...result("paused", "Follow-up paused."), ...view };
  if (nowMs < f.dueMs || o.quiet) return { ...result("waiting", "Waiting for the agreed time."), ...view };
  if (records.problem) return { ...result("unknown", records.problem), ...view };
  const review = reviewOf(o, seen.flatMap(s => s.verdict === "uncertain" ? [s.item] : []));
  if (!isCovered(o)) return { ...result("unknown", "Reply status unknown. A channel or part of the waiting period is unavailable."), ...view, ...review };
  if (review.review || (!f.contact && !f.thread)) return { ...result("unknown", "Reply status unknown. Check the person and topic."), ...view, ...review };
  const draft = draftText(f, o.row.title), key = cycleKey(o, draft);
  if (f.discardedAtDueMs === f.dueMs) return { ...result("due", "Draft discarded. Do not prepare another draft for this reminder."), ...view, key };
  const reason = "No matching reply in the checked channels." + (has("auto") ? " An automatic reply arrived." : "") + (has("other") ? " A message about another topic arrived." : "");
  return { ...result("due", reason), ...view, key, draft };
}

function checkedText(value: string, limit: number): string {
  const text = value.trim();
  if (text.length > limit) throw new Error("This text is too long. Use at most " + limit + " characters.");
  return text;
}

function checkedDeal(store: WorkspaceStore, dealID: string, contact: string | undefined): string {
  const row = liveDeal(store, dealID);
  if (!row) throw new Error("Choose a deal from this workspace.");
  if (!dealFits(row, contact, personOf(store, contact))) throw new Error("This deal belongs to another person or company.");
  return row.id;
}

function withDetails(store: WorkspaceStore, f: Follow, d: FollowDetails): Follow {
  if (d.channel && !FOLLOW_CHANNELS.some(c => c === d.channel)) throw new Error("Choose mail, chat or other as the channel.");
  const next: Follow = { ...f };
  const set = (key: "purpose" | "template" | "channel" | "deal", value: string | undefined) => {
    if (value === undefined) return;
    if (value) next[key] = value;
    else delete next[key];
  };
  set("purpose", d.purpose === undefined ? undefined : checkedText(d.purpose, FOLLOW_LIMITS.purpose));
  set("template", d.template === undefined ? undefined : checkedText(d.template, FOLLOW_LIMITS.template));
  set("channel", d.channel);
  set("deal", d.dealID ? checkedDeal(store, d.dealID, f.contact) : d.dealID);
  return next;
}

interface StartInput {
  store: WorkspaceStore;
  sources: readonly BriefingSource[];
  nowMs: number;
  action: Extract<FollowAction, { op: "follow" }>;
  previous: Follow | undefined;
}

/** Readable messages linked to this task, narrowed to the chosen person. */
function startingPoint({ store, sources, nowMs, action }: StartInput): BriefingItem[] {
  const { taskRowID, contactID } = action;
  if (contactID !== undefined && !allPeople(store).some(p => p.id === contactID && !p.archived)) throw new Error("Choose a person from this workspace.");
  const linked = sources.filter(isChannel).flatMap(s => s.items.filter(i => i.atMs >= s.fromMs && i.atMs <= s.toMs && i.atMs <= nowMs).map(commitmentEvidence)
    .filter(i => taskIDs(i).includes(taskRowID) && !i.quoted && i.reply !== "other" && i.reply !== "auto"));
  if (contactID !== undefined && !linked.length) return [];
  const basis = contactID === undefined ? linked : linked.filter(i => {
    const ids = scopeIDs(i, "contactID");
    return !ids.length || ids.includes(contactID);
  });
  if (!basis.length || !consistent(basis)) throw new Error("Link the task to one person and topic first.");
  return basis;
}

export function startFollow(o: StartInput): Follow {
  const { store, action, previous } = o;
  const basis = startingPoint(o);
  const people = common(basis, "contactID");
  if (action.contactID === undefined && people.length > 1) throw new Error("The linked messages name several people. Choose the contact first.");
  const contact = action.contactID ?? people[0];
  const person = contact ? allPeople(store).find(p => p.id === contact) : undefined;
  if (person?.archived) throw new Error("Choose a person from this workspace.");
  const only = (key: ScopeKey) => { const ids = common(basis, key); return ids.length === 1 ? ids[0] : undefined; };
  const project = only("projectID"), period = only("periodID");
  const hrefs = [...new Set(basis.map(i => i.href))], threads = hrefs.filter(href => href.startsWith(MAIL_LINK));
  if (action.source !== undefined && !hrefs.includes(action.source)) throw new Error("Choose a message that is linked to this task.");
  const thread = threads.length === 1 ? threads[0] : undefined;
  const origin = action.source ?? thread ?? (hrefs.length === 1 ? hrefs[0] : undefined);
  return withDetails(store, {
    sinceMs: o.nowMs, dueMs: action.dueMs, state: "waiting", channels: [...new Set(o.sources.filter(isChannel).map(channelID))],
    ...(action.runID ? { runID: action.runID } : {}),
    ...(!contact && thread ? { thread: threadID(thread) } : {}), ...(contact ? { contact: scopeID(contact) } : {}), ...(person ? { crm: true } : {}),
    ...(project ? { project: scopeID(project) } : {}), ...(period ? { period: scopeID(period) } : {}), ...(origin ? { origin: threadID(origin) } : {}),
    ...(previous?.confirmations ? { confirmations: previous.confirmations } : {}),
  }, action);
}

interface ChangeInput {
  store: WorkspaceStore;
  sources: readonly BriefingSource[];
  nowMs: number;
  action: Exclude<FollowAction, { op: "follow" }>;
  follow: Follow;
  current: FollowUpState | undefined;
}

// Only a deliberate confirmation of this cycle, never a draft, app launch or retry.
function confirmSent({ sources, nowMs, follow: f, current }: ChangeInput, action: Extract<FollowAction, { op: "confirm_sent" }>): Follow {
  if (current?.status !== "due" || current.key !== action.key ||
      !Number.isSafeInteger(action.sentMs) || action.sentMs < f.dueMs || action.sentMs > nowMs) {
    throw new Error("Review the current follow-up and confirm when you sent the message.");
  }
  const sent = { sinceMs: f.sinceMs, dueMs: f.dueMs, sentMs: action.sentMs, ...(action.runID ? { runID: action.runID } : {}) };
  const next: Follow = {
    ...f, sinceMs: action.sentMs, dueMs: action.dueMs, channels: [...new Set(sources.filter(isChannel).map(channelID))],
    confirmations: [...(f.confirmations ?? []), sent],
  };
  delete next.discardedAtDueMs;
  delete next.draft;
  return next;
}

/** Returns the next record. Nothing here sends a message or opens a channel. */
export function changeFollow(o: ChangeInput): Follow {
  const { action, follow: f, current } = o;
  const next: Follow = { ...f };
  switch (action.op) {
    case "confirm_sent": return confirmSent(o, action);
    case "discard":
      if (!current?.draft || current.key !== action.key) throw new Error("Review the current draft before discarding it.");
      delete next.draft;
      return { ...next, discardedAtDueMs: f.dueMs };
    case "edit": {
      const text = checkedText(action.text, FOLLOW_LIMITS.draft);
      if (!text || current?.status !== "due" || current.key !== action.key) throw new Error("Review the current follow-up before editing its draft.");
      delete next.discardedAtDueMs;
      return { ...next, draft: { text, sinceMs: f.sinceMs } };
    }
    case "not_reply": {
      const review = current?.review;
      if (!review || review.key !== action.key) throw new Error("The messages changed. Review them again.");
      return { ...next, ignored: [...new Set([...(f.ignored ?? []), ...review.evidence.map(messageKey)])].slice(-IGNORED_LIMIT) };
    }
    case "details": {
      const { purpose, dealID, template, channel } = action;
      if ([purpose, dealID, template, channel].every(value => value === undefined)) throw new Error("Choose what to change about this follow-up.");
      return withDetails(o.store, f, action);
    }
    case "snooze":
      if (current?.status === "answered") throw new Error("A reply has already arrived.");
      delete next.discardedAtDueMs;
      return { ...next, dueMs: action.dueMs, state: "waiting" };
    case "pause": return { ...next, state: "paused" };
    case "answered":
    case "done":
      delete next.draft;
      return { ...next, state: action.op };
  }
}
