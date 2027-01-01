// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export interface Account { accountID: string; network?: string; status?: string; user: { id: string; fullName?: string; username?: string } }
export interface Chat { accountID: string; id: string; network?: string; title: string; type: string; unreadCount?: number }
export interface Message { accountID: string; chatID: string; id: string; senderID: string; senderName?: string; timestamp: string; text?: string; isSender: boolean }
export type Reason = "Question for you" | "Your promise" | "Waiting for them";
export interface Annotation {
  person?: string; company?: string; project?: string; task?: string; email?: string;
  completedTask?: boolean; confirmed?: boolean; rejected?: boolean; reason?: Reason; read?: boolean;
}
export interface Thread {
  localAccess?: boolean;
  chat: Chat; messages: Message[]; at: number; cursor: string | null; changes: string[];
  draft?: { body: string; original?: string };
  notes?: Map<string, Annotation>;
  decisions?: Map<string, number>;
}

export const threadKey = (chat: Chat) => JSON.stringify([chat.accountID, chat.id]);
export const participantKey = (chat: Chat, message: Message) => JSON.stringify([chat.network, chat.accountID, message.senderID]);

export function importPage(chat: Chat, page: { at: number; messages: Message[]; cursor: string | null }, previous?: Thread, older = false): Thread {
  const prior = previous && chat.network === previous.chat.network && threadKey(chat) === threadKey(previous.chat) ? previous : undefined;
  const incoming = page.messages.filter(m => m.accountID === chat.accountID && m.chatID === chat.id);
  const known = new Map(prior?.messages.map(m => [m.id, m]));
  // A refresh replaces the visible window. Messages removed at the source must disappear.
  const visible = older ? new Map(known) : new Map<string, Message>();
  const changes = new Set<string>();
  for (const message of incoming) {
    if (older && known.has(message.id)) continue;
    if (!older && (!known.has(message.id) || known.get(message.id)?.text !== message.text)) changes.add(message.id);
    visible.set(message.id, message);
  }
  const messages = [...visible.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const unchanged = (id: string) => {
    const m = visible.get(id), old = known.get(id);
    return !!m && !!old && m.senderID === old.senderID && m.text === old.text && m.timestamp === old.timestamp && m.isSender === old.isSender;
  };
  const draft = prior?.draft;
  return { chat, messages, localAccess: prior?.localAccess,
    draft: draft?.original && !unchanged(draft.original) ? undefined : draft,
    notes: new Map([...prior?.notes ?? []].filter(([id]) => unchanged(id))),
    decisions: new Map([...prior?.decisions ?? []].filter(([id]) => unchanged(id))), at: older && prior ? prior.at : page.at, cursor: page.cursor, changes: older && prior ? prior.changes : [...changes] };
}

// Suggestions only. Never infer an assignment from a group or mark a promise fulfilled by an acknowledgment.
export function suggestions(thread: Thread, now = Date.now()) {
  const open: { message: Message; reason: Reason }[] = [];
  if (thread.chat.type !== "single") return open;
  let directReply = false;
  const answered = new Set<string>();
  const delivered = new Set<string>();
  for (const message of thread.messages) {
    if (!message.senderID) continue;
    const text = message.text?.trim() ?? "";
    const topic = text.match(/\b(angebot|offer|proposal|invoice|rechnung)\b/i)?.[0].toLowerCase();
    const key = JSON.stringify([message.senderID, topic]);
    const replied = directReply || (!!topic && answered.has(topic));
    if (topic && /^(hier (ist|kommt)|anbei|here(?: is|['’]s)|attached)\b/i.test(text) && !text.endsWith("?")) delivered.add(key);
    const promise = /^(ich (schicke|sende|liefere|übernehme|bringe)|i( will|['’]ll) (send|bring|deliver|share))\b/i.test(text)
      && !/\b(vielleicht|eventuell|falls|wenn|maybe|if|possibly|nicht|never)\b|\?/i.test(text);
    if (!thread.notes?.get(message.id)?.completedTask && (thread.decisions?.get(message.id) ?? 0) <= now) {
      const override = thread.notes?.get(message.id)?.reason;
      if (override) {
        if (override === "Question for you" ? !replied : !(topic && delivered.has(key))) open.push({ message, reason: override });
      } else if (promise && !(topic && delivered.has(key))) open.push({ message, reason: message.isSender ? "Your promise" : "Waiting for them" });
      else if (!message.isSender && !replied && text.endsWith("?")) open.push({ message, reason: "Question for you" });
    }
    if (message.isSender && text && !text.endsWith("?") && !/^(danke|thanks|thank you|ok)[.! ]*$/i.test(text)) {
      if (topic) answered.add(topic);
      else if (/^(confirmed|yes|no|ja|nein|bestätigt|passt|agreed|einverstanden)\b/i.test(text)) directReply = true;
    }
    // A standalone answer applies to the closest question, never to the entire history.
    if (!message.isSender && text.endsWith("?")) {
      directReply = false;
      if (topic) answered.delete(topic);
    }
  }
  return open;
}

export const followUp = (thread: Thread, now?: number) => suggestions(thread, now)[0];
export const label = (chat: Chat) => [chat.network, chat.accountID, chat.title].filter(Boolean).join(" · ");
export const byline = (m: Message) => (m.isSender ? "You" : m.senderName || m.senderID) + " · " + new Date(m.timestamp).toLocaleString();

export function entries(threads: Thread[], view: "all" | "forYou" | "brief", now = Date.now()) {
  return threads.flatMap(thread => {
    const pending = suggestions(thread, now);
    const first = pending[0];
    const reasons = new Map(pending.map(s => [s.message.id, s.reason]));
    const changes = new Set(thread.changes);
    const messages = view === "forYou" ? first ? [first.message] : [] : thread.messages;
    return messages.filter(m => view !== "brief" || ((thread.decisions?.get(m.id) ?? 0) <= now && (changes.has(m.id) || reasons.has(m.id))))
      .map(message => ({ thread, message, reason: reasons.get(message.id) }));
  }).sort((a, b) => Date.parse(b.message.timestamp) - Date.parse(a.message.timestamp));
}

export function searchText(thread: Thread, m: Message, links?: {
  projects: { id: string; name: string }[]; tasks: { id: string; title: string }[];
}) {
  const note = thread.notes?.get(m.id);
  return [label(thread.chat), m.senderID, byline(m), m.text, m.timestamp, note?.person, note?.company,
    note?.project && links?.projects.find(p => p.id === note.project)?.name,
    note?.task && links?.tasks.find(t => t.id === note.task)?.title].join(" ");
}

// Resolve calendar days in the explicitly chosen zone. A UTC timestamp alone cannot establish the sender's zone.
export function dueDay(message: Message, timeZone: string) {
  const relative = message.text?.match(/\b(today|tomorrow|heute|morgen)\b/gi);
  if (relative?.length !== 1 || /\b(guten|am|jeden|frühen) morgen\b/i.test(message.text ?? "") || /\b(or|oder|maybe|vielleicht|nicht|not|übermorgen)\b/i.test(message.text ?? "")) return;
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(message.timestamp));
  return /tomorrow|morgen/i.test(relative[0]!) ? new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10) : day;
}

export function participantMatches(threads: Thread[], chat: Chat, message: Message) {
  if (!chat.network || message.isSender) return [];
  const matches = new Map<string, Annotation>();
  for (const t of threads) for (const m of t.messages) {
    const n = t.notes?.get(m.id);
    if (!m.isSender && n?.confirmed && n.email && participantKey(t.chat, m) === participantKey(chat, message)) {
      matches.set(n.email, { person: n.person, company: n.company, email: n.email });
    }
  }
  return [...matches.values()];
}

export function taskLink(task?: { id: string; data: { state: string } }) {
  return { task: task?.id, completedTask: task?.data.state === "done" };
}

export function dateConflict(messages: Pick<Message, "text">[]) {
  const dates = new Set<string>();
  const days = ["monday", "montag", "tuesday", "dienstag", "wednesday", "mittwoch", "thursday", "donnerstag", "friday", "freitag", "saturday", "samstag", "sunday", "sonntag"];
  for (const m of messages) {
    const day = m.text?.match(/\b(monday|montag|tuesday|dienstag|wednesday|mittwoch|thursday|donnerstag|friday|freitag|saturday|samstag|sunday|sonntag|\d{4}-\d{2}-\d{2})\b/i)?.[0];
    if (!day) continue;
    const index = days.indexOf(day.toLowerCase());
    dates.add(index === -1 ? day : String(Math.floor(index / 2)));
  }
  return dates.size > 1;
}

// Revalidate the previously loaded range before publishing anything. Never retain a disappeared
// message by unioning an old page into the refreshed one.
export async function refreshRange<T extends { messages: Message[]; cursor: string | null }>(
  previous: { chat: Chat; cursor: string | null; messages: Pick<Message, "id" | "timestamp">[] }, first: T, load: (cursor: string) => Promise<T>,
): Promise<T> {
  const oldest = previous.messages.at(-1);
  const seen = new Set<string>();
  const messages = new Map<string, Message>();
  let page = first;
  for (;;) {
    for (const m of page.messages) if (m.accountID === previous.chat.accountID && m.chatID === previous.chat.id && !messages.has(m.id)) messages.set(m.id, m);
    if (!page.cursor || !oldest || (previous.cursor && (messages.has(oldest.id) || page.messages.some(m =>
      m.accountID === previous.chat.accountID && m.chatID === previous.chat.id && Date.parse(m.timestamp) < Date.parse(oldest.timestamp))))) break;
    if (seen.has(page.cursor) || seen.size >= 100) throw new Error("History incomplete. Reconnect and load a shorter range.");
    seen.add(page.cursor);
    page = await load(page.cursor);
  }
  return { ...first, messages: [...messages.values()], cursor: page.cursor };
}
