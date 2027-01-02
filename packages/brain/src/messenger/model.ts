// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Shared by the web client and the host. Pure functions only, no network, no storage, no model calls.

export interface Account {
  accountID: string;
  network?: string | undefined;
  status?: string | undefined;
  user: { id: string; fullName?: string | undefined; username?: string | undefined };
}
export interface Chat {
  accountID: string;
  id: string;
  network?: string | undefined;
  title: string;
  type: string;
  unreadCount?: number | undefined;
}
export interface Message {
  accountID: string;
  chatID: string;
  id: string;
  senderID: string;
  senderName?: string | undefined;
  timestamp: string;
  text?: string | undefined;
  isSender: boolean;
}
export type Reason = "Question for you" | "Your promise" | "Waiting for them";
export interface Annotation {
  person?: string | undefined;
  company?: string | undefined;
  project?: string | undefined;
  task?: string | undefined;
  email?: string | undefined;
  completedTask?: boolean | undefined;
  confirmed?: boolean | undefined;
  rejected?: boolean | undefined;
  reason?: Reason | undefined;
  read?: boolean | undefined;
}
export interface Draft { body: string; original?: string | undefined }
export interface Thread {
  localAccess?: boolean | undefined;
  /** The owner chose to keep this chat on the Based host. */
  kept?: boolean | undefined;
  chat: Chat;
  messages: Message[];
  at: number;
  cursor: string | null;
  /** Older messages exist, but only the newest ones are held. There is no way to load them from here. */
  trimmed?: boolean | undefined;
  changes: string[];
  draft?: Draft | undefined;
  notes?: Map<string, Annotation> | undefined;
  decisions?: Map<string, number> | undefined;
}
/** The part of a Based task that decides whether a linked message is still open. */
export interface LinkedTask { id: string; title?: string | undefined; data: { state: string; source?: string | undefined } }
export interface Suggestion { message: Message; reason: Reason }
export interface Entry { thread: Thread; message: Message; reason?: Reason | undefined }
export interface Page { at: number; messages: Message[]; cursor: string | null; trimmed?: boolean | undefined }

/** Last valid time. Unlike Infinity it survives JSON, so a dismissal stays a dismissal on the host. */
export const DISMISSED = 8.64e15;

export const threadKey = (chat: Pick<Chat, "accountID" | "id">): string => JSON.stringify([chat.accountID, chat.id]);
export const participantKey = (chat: Chat, message: Message): string => JSON.stringify([chat.network, chat.accountID, message.senderID]);

/** Newest first and never more than `limit`. Behind a cut the cursor would skip messages, so it goes too. */
export function newest<T extends { messages: Message[]; cursor: string | null; trimmed?: boolean | undefined }>(range: T, limit = Infinity): T {
  const messages = [...range.messages].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return messages.length > limit ? { ...range, messages: messages.slice(0, limit), cursor: null, trimmed: true } : { ...range, messages };
}

export function importPage(chat: Chat, page: Page, previous?: Thread, older = false, limit = Infinity): Thread {
  const prior = previous && chat.network === previous.chat.network && threadKey(chat) === threadKey(previous.chat) ? previous : undefined;
  const incoming = page.messages.filter(m => m.accountID === chat.accountID && m.chatID === chat.id);
  const known = new Map(prior?.messages.map(m => [m.id, m]));
  // A refresh replaces the visible window. Messages removed at the source must disappear.
  const range = older ? [...known.values(), ...incoming.filter(m => !known.has(m.id))] : incoming;
  const held = newest({ cursor: page.cursor, trimmed: page.trimmed || undefined, messages: [...new Map(range.map(m => [m.id, m])).values()] }, limit);
  const visible = new Map(held.messages.map(m => [m.id, m]));
  const changes = new Set<string>();
  // Pages shift with every new message, so a refresh may reach further back than before. What lies behind a
  // known cursor or a cut is history that was never loaded, not news. In a complete history a late message is news.
  const oldest = prior?.cursor || prior?.trimmed ? prior.messages.at(-1) : undefined;
  const behind = (message: Message) => !!oldest && Date.parse(message.timestamp) < Date.parse(oldest.timestamp);
  for (const message of older ? [] : held.messages) {
    const old = known.get(message.id);
    if (old ? old.text !== message.text : !behind(message)) changes.add(message.id);
  }
  const unchanged = (id: string) => {
    const m = visible.get(id), old = known.get(id);
    return !!m && !!old && m.senderID === old.senderID && m.text === old.text && m.timestamp === old.timestamp && m.isSender === old.isSender;
  };
  const draft = prior?.draft;
  return { chat, messages: held.messages, localAccess: prior?.localAccess, kept: prior?.kept,
    // The own text stays. Only its reference goes when the message it answers is gone or reads differently.
    draft: draft?.original && !unchanged(draft.original) ? { body: draft.body } : draft,
    notes: new Map([...prior?.notes ?? []].filter(([id]) => unchanged(id))),
    decisions: new Map([...prior?.decisions ?? []].filter(([id]) => unchanged(id))), at: older && prior ? prior.at : page.at,
    cursor: held.cursor, trimmed: held.trimmed, changes: older && prior ? prior.changes.filter(id => visible.has(id)) : [...changes] };
}

/** The live task decides. The copy made when linking only counts while the task is not loaded here. */
function finished(note: Annotation | undefined, tasks?: readonly LinkedTask[]): boolean {
  const task = note?.task ? tasks?.find(t => t.id === note.task) : undefined;
  return task ? task.data.state === "done" : !!note?.completedTask;
}

// Suggestions only. Never infer an assignment from a group or mark a promise fulfilled by an acknowledgment.
export function suggestions(thread: Thread, now = Date.now(), tasks?: readonly LinkedTask[]): Suggestion[] {
  const open: Suggestion[] = [];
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
    if (!finished(thread.notes?.get(message.id), tasks) && (thread.decisions?.get(message.id) ?? 0) <= now) {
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

export const followUp = (thread: Thread, now?: number, tasks?: readonly LinkedTask[]): Suggestion | undefined => suggestions(thread, now, tasks)[0];
export const label = (chat: Chat): string => [chat.network, chat.accountID, chat.title].filter(Boolean).join(" · ");
export const byline = (m: Message): string => (m.isSender ? "You" : m.senderName || m.senderID) + " · " + new Date(m.timestamp).toLocaleString();

export function entries(threads: readonly Thread[], view: "all" | "forYou" | "brief", now = Date.now(), tasks?: readonly LinkedTask[]): Entry[] {
  return threads.flatMap(thread => {
    const pending = suggestions(thread, now, tasks);
    const first = pending[0];
    const reasons = new Map(pending.map(s => [s.message.id, s.reason]));
    // Something marked as read in Based is no news any more. An open promise stays open.
    const changes = new Set(thread.changes.filter(id => !thread.notes?.get(id)?.read));
    const messages = view === "forYou" ? first ? [first.message] : [] : thread.messages;
    return messages.filter(m => view !== "brief" || ((thread.decisions?.get(m.id) ?? 0) <= now && (changes.has(m.id) || reasons.has(m.id))))
      .map(message => ({ thread, message, reason: reasons.get(message.id) }));
  }).sort((a, b) => Date.parse(b.message.timestamp) - Date.parse(a.message.timestamp));
}

export function searchText(thread: Thread, m: Message, links?: {
  projects: { id: string; name: string }[]; tasks: { id: string; title: string }[];
}): string {
  const note = thread.notes?.get(m.id);
  return [label(thread.chat), m.senderID, byline(m), m.text, m.timestamp, note?.person, note?.company,
    note?.project && links?.projects.find(p => p.id === note.project)?.name,
    note?.task && links?.tasks.find(t => t.id === note.task)?.title].join(" ");
}

// Resolve calendar days in the explicitly chosen zone. A UTC timestamp alone cannot establish the sender's zone.
export function dueDay(message: Message, timeZone: string): string | undefined {
  const relative = message.text?.match(/\b(today|tomorrow|heute|morgen)\b/gi);
  if (relative?.length !== 1 || /\b(guten|am|jeden|frühen) morgen\b/i.test(message.text ?? "") || /\b(or|oder|maybe|vielleicht|nicht|not|übermorgen)\b/i.test(message.text ?? "")) return undefined;
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(message.timestamp));
  return /tomorrow|morgen/i.test(relative[0]!) ? new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10) : day;
}

export function participantMatches(threads: readonly Thread[], chat: Chat, message: Message): Annotation[] {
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

export function taskLink(task?: LinkedTask): Pick<Annotation, "task" | "completedTask"> {
  return { task: task?.id, completedTask: task?.data.state === "done" };
}

// Revalidate the previously loaded range before publishing anything. Never retain a disappeared
// message by unioning an old page into the refreshed one. With a limit only the newest messages stay.
export async function refreshRange<T extends { messages: Message[]; cursor: string | null; trimmed?: boolean | undefined }>(
  previous: { chat: Chat; cursor: string | null; trimmed?: boolean | undefined; messages: Pick<Message, "id" | "timestamp">[] },
  first: T, load: (cursor: string) => Promise<T>, limit = Infinity,
): Promise<T> {
  const oldest = previous.messages.at(-1);
  const partial = !!previous.cursor || !!previous.trimmed;
  const ours = (m: Message) => m.accountID === previous.chat.accountID && m.chatID === previous.chat.id;
  const seen = new Set<string>();
  const messages = new Map<string, Message>();
  let page = first;
  for (;;) {
    const own = page.messages.filter(ours);
    for (const m of own) if (!messages.has(m.id)) messages.set(m.id, m);
    if (!page.cursor || !oldest || messages.size >= limit) break;
    if (partial && (messages.has(oldest.id) || own.some(m => Date.parse(m.timestamp) < Date.parse(oldest.timestamp)))) break;
    if (seen.has(page.cursor) || seen.size >= 100) throw new Error("History incomplete. Reconnect and load a shorter range.");
    seen.add(page.cursor);
    page = await load(page.cursor);
  }
  return newest({ ...first, messages: [...messages.values()], cursor: page.cursor }, limit);
}
