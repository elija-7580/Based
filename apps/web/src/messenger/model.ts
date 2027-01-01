// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export interface Account { accountID: string; network?: string; status?: string; user: { id: string; fullName?: string; username?: string } }
export interface Chat { accountID: string; id: string; network?: string; title: string; type: string; unreadCount?: number }
export interface Message { accountID: string; chatID: string; id: string; senderID: string; senderName?: string; timestamp: string; text?: string; isSender: boolean }
export interface Thread { chat: Chat; messages: Message[]; at: number; cursor: string | null; changes: string[] }

export const threadKey = (chat: Chat) => JSON.stringify([chat.accountID, chat.id]);
export const participantKey = (chat: Chat, message: Message) => JSON.stringify([chat.network, chat.accountID, message.senderID]);

export function importPage(chat: Chat, page: { at: number; messages: Message[]; cursor: string | null }, previous?: Thread, older = false): Thread {
  const prior = previous && threadKey(chat) === threadKey(previous.chat) ? previous : undefined;
  const incoming = page.messages.filter(m => m.accountID === chat.accountID && m.chatID === chat.id);
  const known = new Map(prior?.messages.map(m => [m.id, m]));
  // A refresh replaces the visible window. Messages removed at the source must disappear.
  const visible = older ? known : new Map<string, Message>();
  const changes = new Set<string>();
  for (const message of incoming) {
    if (older && known.has(message.id)) continue;
    if (!older && (!known.has(message.id) || known.get(message.id)?.text !== message.text)) changes.add(message.id);
    visible.set(message.id, message);
  }
  const messages = [...visible.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return { chat, messages, at: older && prior ? prior.at : page.at, cursor: page.cursor, changes: older && prior ? prior.changes : [...changes] };
}

// Suggestions only. Never infer an assignment from a group or mark a promise fulfilled by an acknowledgment.
export function followUp(thread: Thread) {
  if (thread.chat.type !== "single") return;
  let replied = false;
  for (const message of thread.messages) {
    const text = message.text?.trim() ?? "";
    if (/^(ich (schicke|sende|liefere|übernehme|bringe)|i( will|['’]ll) (send|bring|deliver|share))\b/i.test(text)) {
      return { message, reason: message.isSender ? "Your promise" : "Waiting for them" };
    }
    if (!message.isSender && !replied && text.endsWith("?")) return { message, reason: "Question for you" };
    if (message.isSender) replied = true;
  }
}
