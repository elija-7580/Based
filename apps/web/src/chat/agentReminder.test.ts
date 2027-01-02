// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { fromMs, TALK_KEY, type NotificationData, type Rec } from "@based/brain";
import { agentReminder, remindLater } from "./agentReminder.js";

const now = Date.UTC(2027, 0, 2, 9);
const stamp = fromMs(now);
function notice(kind: string, patch: Partial<NotificationData> = {}): Rec<NotificationData> {
  return { id: kind, name: "", createdAt: stamp, updatedAt: stamp, data: {
    v: 1, title: "Not on the compact button", kind, key: kind, state: "unseen", at: stamp, target: { type: "row", id: "sample" }, ...patch,
  } };
}

it("returns proactively for a decision, then an event and a due task, without quoting the subject", () => {
  const client = {};
  const decision = notice("taskQuestion"), event = notice("event", { until: fromMs(now + 600_000) });
  const snap = { notifications: [notice("due"), event, decision] };
  expect(agentReminder(client, snap, now)?.label).toBe("A question for you");
  remindLater(client, decision, now);
  expect(agentReminder(client, snap, now)?.label).toBe("Calendar reminder");
  remindLater(client, event, now);
  expect(agentReminder(client, snap, now)?.label).toBe("Task due");
  expect(agentReminder(client, snap, now + 300_000)?.note).toBe(event);
  expect(agentReminder(client, snap, now + 600_000)?.label).toBe("Task due");
  expect(agentReminder(client, snap, now + 900_000)?.note).toBe(decision);
  expect(agentReminder({}, snap, now)?.note).toBe(decision);
  expect(decision.data.state).toBe("unseen");
});

it("respects muted groups, muted agents, completed and read items, and leaves check-ins to their conversation", () => {
  const notifications = [notice("event"), notice("due", { state: "done" }), notice("taskQuestion", { state: "seen" }),
    notice("runFailed", { actor: { kind: "agent", id: "x", name: "A" } }), notice("needsYou", { resolved: true }),
    notice("ping", { key: TALK_KEY }), notice("message"), notice("mention", { target: { type: "unavailable", id: "x" } })];
  expect(agentReminder({}, { notifications, inboxPrefs: { v: 1, muted: ["calendar"], mutedAgents: ["x"] } }, now)).toBeUndefined();
});

it("keeps a configured quiet period in the schedule's time zone, then checks the current inbox", () => {
  const snap = { notifications: [notice("due")], checkIn: {
    id: "schedule", name: "", createdAt: stamp, updatedAt: stamp, data: {
      v: 1 as const, prompt: "", agentID: "test", when: "every 2h", enabled: true, checkIn: { from: 10, to: 15 }, timeZone: "UTC",
    },
  } };
  expect(agentReminder({}, snap, now)).toBeUndefined();
  expect(agentReminder({}, snap, now + 3_600_000)?.label).toBe("Task due");
  expect(agentReminder({}, { ...snap, notifications: [] }, now + 3_600_000)).toBeUndefined();
});

it("does not substitute a different reminder after the selected one expired or synced as done", () => {
  const event = notice("event", { until: stamp });
  expect(agentReminder({}, { notifications: [event, notice("due")] }, now, event.id)).toBeUndefined();
  expect(agentReminder({}, { notifications: [notice("due")] }, now, event.id)).toBeUndefined();
});
