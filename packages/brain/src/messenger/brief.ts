// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { byline, entries, threadKey, type Entry, type LinkedTask, type Message, type Reason, type Thread } from "./model.js";

// One line per matter: a linked mail task, the chat that moved its date and the own confirmation belong
// together. The link was confirmed by the owner. Nothing here guesses that two messages mean the same thing.

const DAYS = ["monday", "montag", "tuesday", "dienstag", "wednesday", "mittwoch", "thursday", "donnerstag", "friday", "freitag", "saturday", "samstag", "sunday", "sonntag"];
const DAY = new RegExp("\\b(" + DAYS.join("|") + "|\\d{4}-\\d{2}-\\d{2})\\b", "gi");
/** "instead of Friday", "statt Freitag": the day that no longer applies. */
const DROPPED = /\b(instead of|from|not|statt|anstatt|von|nicht|kein)\s+(on\s+|am\s+)?$/i;
const AGREED = /^(confirmed|yes|ja|bestätigt|passt|agreed|einverstanden)\b/i;

interface Day { key: string; word: string }

/** Days a text still stands by. A day it rules out counts only when nothing else is named. */
function days(text = ""): Day[] {
  const all = [...text.matchAll(DAY)].map(hit => {
    const index = DAYS.indexOf(hit[0].toLowerCase());
    return { key: index === -1 ? hit[0] : String(Math.floor(index / 2)), word: hit[0], dropped: DROPPED.test(text.slice(0, hit.index)) };
  });
  const kept = all.filter(d => !d.dropped);
  return [...new Map((kept.length ? kept : all).map(({ key, word }) => [key, { key, word }])).values()];
}

export function dateConflict(messages: readonly Pick<Message, "text">[]): boolean {
  return new Set(messages.flatMap(m => days(m.text).slice(0, 1).map(d => d.key))).size > 1;
}

export interface DateChange { from: string; to: string; confirmed: boolean }
export interface BriefRow extends Entry {
  key: string;
  /** Every changed or open message behind this line, newest first. */
  evidence: Entry[];
  change?: DateChange | undefined;
  task?: LinkedTask | undefined;
  next: string;
}

const time = (m: Message): number => Date.parse(m.timestamp);

/** A moved date needs the old day from the linked task. Two days in unrelated messages are no move. */
function dateChange(evidence: readonly Entry[], task: LinkedTask | undefined): DateChange | undefined {
  const before = task?.data.state === "done" ? [] : days(task?.title);
  if (before.length !== 1) return undefined;
  const named = evidence.find(e => days(e.message.text).length > 0);
  const after = named ? days(named.message.text) : [];
  if (!named || after.length !== 1 || after[0]!.key === before[0]!.key) return undefined;
  // Only the own side confirms, and only in a direct chat after the new date was named.
  const confirmed = named.thread.chat.type === "single" && (named.message.isSender
    || named.thread.messages.some(m => m.isSender && time(m) > time(named.message) && AGREED.test(m.text?.trim() ?? "")));
  return { from: before[0]!.word, to: after[0]!.word, confirmed };
}

function nextStep(reason: Reason | undefined, change: DateChange | undefined, network: string | undefined): string {
  if (change) return change.confirmed ? "Update the linked task" : "Confirm the new date";
  if (reason === "Question for you") return "Reply in " + (network || "Beeper");
  if (reason === "Your promise") return "Keep or move your promise";
  return reason ? "Follow up if it is late" : "Read the update";
}

/** The same lines for Home and the main conversation. Newest matter first. */
export function briefRows(threads: readonly Thread[], now = Date.now(), tasks?: readonly LinkedTask[]): BriefRow[] {
  const linked = (thread: Thread, id: string) => tasks?.find(t => t.id === thread.notes?.get(id)?.task);
  const groups = new Map<string, { task?: LinkedTask | undefined; evidence: Entry[] }>();
  for (const entry of entries(threads, "brief", now, tasks)) {
    const { thread, message, reason } = entry;
    const inChat = new Set(thread.messages.flatMap(m => linked(thread, m.id) ?? []));
    // "Confirmed" carries no link of its own. It joins the task only if the direct chat has exactly one.
    const answer = !reason && message.isSender && thread.chat.type === "single" && AGREED.test(message.text?.trim() ?? "");
    const task = linked(thread, message.id) ?? (answer && inChat.size === 1 ? [...inChat][0] : undefined);
    const key = task ? "task:" + task.id : reason ? threadKey(thread.chat) + message.id : threadKey(thread.chat);
    const group = groups.get(key) ?? { task, evidence: [] };
    groups.set(key, { ...group, evidence: [...group.evidence, entry] });
  }
  return [...groups].map(([key, { task, evidence }]) => {
    const change = dateChange(evidence, task);
    const lead = evidence.find(e => e.reason) ?? evidence.find(e => days(e.message.text).length > 0 && change) ?? evidence[0]!;
    return { ...lead, key, evidence, change, task, next: nextStep(lead.reason, change, lead.thread.chat.network) };
  });
}

/** What changed, what it means, who said it and what to do now. */
export function briefLine({ message, evidence, change, task, next }: BriefRow): string {
  const origin = task?.data.source?.startsWith("mail:") ? " (from mail)" : "";
  return [
    change && `${change.from} → ${change.to}, ${change.confirmed ? "you confirmed" : "not confirmed"}`,
    (message.text ?? "No text").slice(0, 160),
    byline(message),
    task?.title && "Task: " + task.title + origin,
    evidence.length > 1 && `${evidence.length} messages`,
    "Next: " + next,
  ].filter(Boolean).join(" · ");
}
