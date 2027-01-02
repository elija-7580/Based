// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { answeredDate, confirmsDay, mentions, stated, type Day } from "./dates.js";
import { byline, entries, threadKey, type Entry, type LinkedTask, type Message, type Reason, type Thread } from "./model.js";

// One line per matter: a linked mail task, the chat that moved its date and the own confirmation belong
// together. The link was confirmed by the owner. Nothing here guesses that two messages mean the same thing.

export interface DateChange {
  from: string;
  /** The new day, or every day still in question when it is unclear. */
  to: string;
  confirmed: boolean;
  /** Two days at once, a contradiction, or the old day fell away without a new one. */
  unclear?: boolean | undefined;
}
export interface BriefRow extends Entry {
  key: string;
  /** Every message behind this line, newest first. Each one can be opened on its own. */
  evidence: Entry[];
  change?: DateChange | undefined;
  task?: LinkedTask | undefined;
  next: string;
}

const time = (m: Message): number => Date.parse(m.timestamp);
const newestFirst = (evidence: readonly Entry[]): Entry[] => [...evidence].sort((a, b) => time(b.message) - time(a.message));
const sourceKey = ({ thread, message }: Entry): string => threadKey(thread.chat) + message.id;

/** The days that still stand: the newest statement of each person, without what a newer message rules out. */
function standing(evidence: readonly Entry[]): { days: Day[]; ruledOut: ReadonlySet<string> } {
  const spoken = new Set<string>(), ruledOut = new Set<string>(), days = new Map<string, Day>();
  for (const { thread, message } of evidence) {
    const named = mentions(message.text), speaker = threadKey(thread.chat) + message.senderID;
    if (!named.length) continue;
    if (!spoken.has(speaker)) for (const day of stated(message.text)) if (!ruledOut.has(day.key)) days.set(day.key, day);
    spoken.add(speaker);
    for (const day of named) if (day.dropped) ruledOut.add(day.key);
  }
  return { days: [...days.values()], ruledOut };
}

/**
 * Newer messages of the same direct chat that name another day or rule this one out, without being linked.
 * They may be about something else, so they never set a date. They only stop the line from sounding certain.
 */
function doubts(evidence: readonly Entry[], key: string): Entry[] {
  const held = new Set(evidence.map(sourceKey));
  return [...new Set(evidence.map(e => e.thread))].filter(t => t.chat.type === "single").flatMap(thread => {
    const from = thread.messages.findIndex(m => held.has(sourceKey({ thread, message: m })) && stated(m.text).some(d => d.key === key));
    return thread.messages.slice(0, Math.max(0, from)).map(message => ({ thread, message }))
      .filter(e => !held.has(sourceKey(e)) && mentions(e.message.text).some(d => d.dropped ? d.key === key : d.key !== key));
  });
}

interface Dated { change?: DateChange | undefined; evidence: readonly Entry[] }

/** A moved date needs the old day from the linked task. Two days in unrelated messages are no move. */
function dated(evidence: readonly Entry[], task: LinkedTask | undefined): Dated {
  const [before, ...others] = task?.data.state === "done" ? [] : stated(task?.title);
  if (!before || others.length) return { evidence };
  const unclear = (to: string, from = evidence): Dated => ({ evidence: from, change: { from: before.word, to, confirmed: false, unclear: true } });
  const { days, ruledOut } = standing(evidence), [after, ...more] = days;
  if (!after) return ruledOut.has(before.key) ? unclear("no new date") : { evidence };
  if (more.length) return unclear(days.map(d => d.word).join(" or "));
  if (after.key === before.key) return { evidence };
  const rivals = doubts(evidence, after.key);
  if (rivals.length) {
    const named = new Map([after, ...rivals.flatMap(e => stated(e.message.text))].map(d => [d.key, d.word]));
    return unclear(named.size > 1 ? [...named.values()].join(" or ") : "no new date", newestFirst([...evidence, ...rivals]));
  }
  const confirmed = evidence.some(({ thread, message }) =>
    confirmsDay(thread, message, after.key, thread.notes?.get(message.id)?.task === task?.id));
  return { evidence, change: { from: before.word, to: after.word, confirmed } };
}

function nextStep(reason: Reason | undefined, change: DateChange | undefined, network: string | undefined): string {
  if (change?.unclear) return "Ask which date applies";
  if (change) return change.confirmed ? "Update the linked task" : "Confirm the new date";
  if (reason === "Question for you") return "Reply in " + (network || "Beeper");
  if (reason === "Your promise") return "Keep or move your promise";
  return reason ? "Follow up if it is late" : "Read the update";
}

/** The message that stands for the line. Something open first, then what the other side said about the date. */
function leading(evidence: readonly Entry[], change: DateChange | undefined): Entry {
  const named = change ? evidence.filter(e => mentions(e.message.text).length > 0) : [];
  return evidence.find(e => e.reason) ?? named.find(e => !e.message.isSender) ?? named[0] ?? evidence[0]!;
}

/** The same lines for Home and the main conversation. Newest matter first. */
export function briefRows(threads: readonly Thread[], now = Date.now(), tasks?: readonly LinkedTask[]): BriefRow[] {
  const linked = (thread: Thread, id: string) => tasks?.find(t => t.id === thread.notes?.get(id)?.task);
  const groups = new Map<string, { task?: LinkedTask | undefined; evidence: Entry[] }>();
  for (const entry of entries(threads, "brief", now, tasks)) {
    const { thread, message, reason } = entry;
    // "Confirmed" carries no link of its own. It belongs to the task of the message it answers, if that is clear.
    const asked = reason ? undefined : answeredDate(thread, message);
    const task = linked(thread, message.id) ?? (asked && linked(thread, asked.id));
    const key = task ? "task:" + task.id : reason ? threadKey(thread.chat) + message.id : threadKey(thread.chat);
    const group = groups.get(key) ?? { task, evidence: [] };
    groups.set(key, { ...group, evidence: [...group.evidence, entry, ...task && asked ? [{ thread, message: asked }] : []] });
  }
  return [...groups].map(([key, { task, evidence: found }]) => {
    // An answered message can arrive twice, with the answer and as news of its own. That one knows its reason.
    const unique = new Map([...found].sort((a, b) => Number(!!a.reason) - Number(!!b.reason)).map(e => [sourceKey(e), e]));
    const { evidence, change } = dated(newestFirst([...unique.values()]), task), lead = leading(evidence, change);
    return { ...lead, key, evidence: [...evidence], change, task, next: nextStep(lead.reason, change, lead.thread.chat.network) };
  });
}

/** What changed, what it means, who said it and what to do now. */
export function briefLine({ message, evidence, change, task, next }: BriefRow): string {
  const origin = task?.data.source?.startsWith("mail:") ? " (from mail)" : "";
  return [
    change && `${change.from} → ${change.to}, ${change.unclear ? "unclear" : change.confirmed ? "you confirmed" : "not confirmed"}`,
    (message.text ?? "No text").slice(0, 160),
    byline(message),
    task?.title && "Task: " + task.title + origin,
    evidence.length > 1 && `${evidence.length} messages`,
    "Next: " + next,
  ].filter(Boolean).join(" · ");
}
