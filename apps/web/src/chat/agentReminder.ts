// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { agentMuted, inboxCategory, inHours, TALK_KEY, toMs, type AgentSnapshot, type NotificationData, type Rec } from "@based/brain";
import { targetRoute } from "../inbox/model.js";

type Snapshot = Pick<AgentSnapshot, "notifications" | "inboxPrefs" | "checkIn">;
type Notice = Rec<NotificationData>;

// Only real reminders already produced by the inbox. The compact mark never reveals the subject.
function reason(kind: string) {
  switch (kind) {
    case "needsYou": return { label: "Approval needed", rank: 0 };
    case "taskQuestion": return { label: "A question for you", rank: 0 };
    case "event": return { label: "Calendar reminder", rank: 1 };
    case "ping": return { label: "New message", rank: 2 };
    case "runFailed": case "routineFailed": return { label: "Couldn’t finish", rank: 3 };
    case "due": return { label: "Task due", rank: 4 };
    case "mention": return { label: "New reply", rank: 5 };
  }
}

// A pause belongs to this workspace and window, never to the synced task or its approval.
const pauses = new WeakMap<object, Map<string, number>>();
export function remindLater(client: object, note: Notice, now = Date.now()) {
  const deadlines = pauses.get(client) ?? new Map<string, number>();
  for (const [id, until] of deadlines) if (until <= now) deadlines.delete(id);
  deadlines.set(note.id, now + (note.data.kind === "event" ? 5 : 15) * 60_000);
  pauses.set(client, deadlines);
}

export function agentReminder(client: object, snap: Snapshot | undefined, now: number, id?: string) {
  const schedule = snap?.checkIn?.data;
  if (schedule?.enabled && schedule.checkIn && !inHours(schedule.checkIn, now, schedule.timeZone)) return;
  const muted = new Set(snap?.inboxPrefs?.mutedAgents);
  const paused = pauses.get(client);
  let best: { note: Notice; label: string; rank: number } | undefined;
  for (const note of snap?.notifications ?? []) {
    const n = note.data;
    if ((id && id !== note.id) || n.state !== "unseen" || n.resolved || n.key === TALK_KEY
      || (n.until !== undefined && toMs(n.until) <= now) || (paused?.get(note.id) ?? 0) > now) continue;
    const hint = reason(n.kind);
    if (!hint || snap?.inboxPrefs?.muted?.includes(inboxCategory(n.kind)) || agentMuted(n, muted) || !targetRoute(n.target)) continue;
    if (!best || hint.rank < best.rank || (hint.rank === best.rank && n.at > best.note.data.at)) best = { note, ...hint };
  }
  return best;
}
