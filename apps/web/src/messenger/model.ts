// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export interface Account { accountID: string; network?: string; status?: string; user: { id: string; fullName?: string; username?: string } }
export interface Chat { accountID: string; id: string; network?: string; title: string; type: string; unreadCount?: number }
export interface Message { accountID: string; chatID: string; id: string; senderID: string; senderName?: string; timestamp: string; text?: string; isSender: boolean }
export interface Thread { chat: Chat; messages: Message[]; at: number; cursor: string | null; changes: string[];
  draft?: { body: string; original?: string };
  notes?: Map<string, { person?: string; company?: string; project?: string; task?: string }>;
  decisions?: Map<string, number>;
}

export const threadKey = (chat: Chat) => JSON.stringify([chat.accountID, chat.id]);
export const participantKey = (chat: Chat, message: Message) => JSON.stringify([chat.network, chat.accountID, message.senderID]);

export function importPage(chat: Chat, page: { at: number; messages: Message[]; cursor: string | null }, previous?: Thread, older = false): Thread {
  const prior = previous && threadKey(chat) === threadKey(previous.chat) ? previous : undefined;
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
  return { chat, messages,
    draft: draft?.original && !unchanged(draft.original) ? undefined : draft,
    notes: new Map([...prior?.notes ?? []].filter(([id]) => unchanged(id))),
    decisions: new Map([...prior?.decisions ?? []].filter(([id]) => unchanged(id))), at: older && prior ? prior.at : page.at, cursor: page.cursor, changes: older && prior ? prior.changes : [...changes] };
}

// Suggestions only. Never infer an assignment from a group or mark a promise fulfilled by an acknowledgment.
export function suggestions(thread: Thread, now = Date.now()) {
  const open: { message: Message; reason: string }[] = [];
  if (thread.chat.type !== "single") return open;
  let replied = false;
  const delivered = new Set<string>();
  for (const message of thread.messages) {
    const text = message.text?.trim() ?? "";
    const topic = text.match(/\b(angebot|offer|proposal|invoice|rechnung)\b/i)?.[0].toLowerCase();
    const key = JSON.stringify([message.senderID, topic]);
    if (topic && /^(hier (ist|kommt)|anbei|here(?: is|['’]s)|attached)\b/i.test(text) && !text.endsWith("?")) delivered.add(key);
    const promise = /^(ich (schicke|sende|liefere|übernehme|bringe)|i( will|['’]ll) (send|bring|deliver|share))\b/i.test(text)
      && !/\b(vielleicht|eventuell|falls|wenn|maybe|if|possibly|nicht|never)\b|\?/i.test(text);
    if ((thread.decisions?.get(message.id) ?? 0) <= now) {
      if (promise && !(topic && delivered.has(key))) open.push({ message, reason: message.isSender ? "Your promise" : "Waiting for them" });
      else if (!message.isSender && !replied && text.endsWith("?")) open.push({ message, reason: "Question for you" });
    }
    if (message.isSender && text && !/^(danke|thanks|thank you|ok)[.! ]*$/i.test(text)) replied = true;
  }
  return open;
}

export const followUp = (thread: Thread, now?: number) => suggestions(thread, now)[0];
export const label = (chat: Chat) => [chat.network, chat.accountID, chat.title].filter(Boolean).join(" · ");
export const byline = (m: Message) => (m.isSender ? "You" : m.senderName || m.senderID) + " · " + new Date(m.timestamp).toLocaleString();

export function entries(threads: Thread[], view: "all" | "forYou" | "brief", now = Date.now()) {
  return threads.flatMap(thread => {
    const first = followUp(thread, now);
    const messages = view === "forYou" ? first ? [first.message] : [] : thread.messages;
    return messages.filter(m => view !== "brief" || thread.changes.includes(m.id) || m === first?.message)
      .map(message => ({ thread, message, reason: message === first?.message ? first.reason : undefined }));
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
