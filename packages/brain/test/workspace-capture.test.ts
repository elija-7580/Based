// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { importAppointments, changeWorkspaceEvent, workspaceEvents } from "../src/calendar/workspace.js";
import { fromMs, listRecords } from "../src/agents/records.js";
import { saveQuickCapture } from "../src/inbox/capture.js";
import { NOTIFICATION_TYPE, type NotificationData } from "../src/inbox/notifications.js";

const at = Date.UTC(2026, 11, 16, 15);
function open(node: string, persistence = new MemoryPersistence()) {
  let now = fromMs(at);
  return new WorkspaceStore({ node, persistence, now: () => ++now });
}
const receipts = (store: WorkspaceStore) => listRecords<NotificationData>(store, NOTIFICATION_TYPE);
describe("Shared calendar", () => {
  const fields = { title: "Review", startMs: at, endMs: at + 3600000, allDay: false };
  it("updates propagate and stale editors cannot delete a newer meeting", () => {
    const a = open("mac"), b = open("phone");
    changeWorkspaceEvent(a, { kind: "create", fields });
    b.applyRemote(a.allRecords());
    const ref = workspaceEvents(b)[0]!.ref!;
    changeWorkspaceEvent(b, { kind: "update", ref, fields: { ...fields, title: "Project review", location: "Krems" } });
    a.applyRemote(b.allRecords());
    expect(workspaceEvents(a)).toMatchObject([{ title: "Project review", location: "Krems" }]);
    expect(() => changeWorkspaceEvent(a, { kind: "delete", ref })).toThrow(/changed/);
    changeWorkspaceEvent(a, { kind: "delete", ref: workspaceEvents(a)[0]!.ref! });
    expect(workspaceEvents(a)).toEqual([]);
  });
  it("imports only new appointments and never imports part of an invalid batch", () => {
    const a = open("mac");
    expect(() => importAppointments(a, [fields, { ...fields, startMs: NaN }])).toThrow();
    expect(workspaceEvents(a)).toHaveLength(0);
    expect(importAppointments(a, [fields, fields])).toEqual(1);
    expect(importAppointments(a, [fields])).toEqual(0);
    expect(workspaceEvents(a)).toHaveLength(1);
  });
  it("rejects a negative duration", () => {
    expect(() => changeWorkspaceEvent(open("a"), { kind: "create", fields: { ...fields, endMs: at - 1 } })).toThrow();
  });
});
describe("Inbox transfers", () => {
  it("retains the asset reference across replay, restart and device sync", () => {
    const p = new MemoryPersistence();
    const a = open("mac", p), b = open("phone");
    const asset = { id: "f".repeat(64), name: "Rechnung.pdf", mime: "application/pdf", size: 3240 };
    const input = { id: "one", at, source: "share" as const, text: "Notes", asset };
    const page = saveQuickCapture(a, input);
    expect(saveQuickCapture(a, input)).toEqual(page);
    const after = open("mac", p);
    b.applyRemote(after.allRecords());
    expect(b.blocks.has(page)).toBe(true);
    expect(receipts(b)).toMatchObject([{ data: { target: { id: page }, captureFile: asset, body: "Invoice or receipt · Share" } }]);
    expect([...b.blocks.values()].some((block) => block.type === "file" && JSON.stringify(block).includes(asset.id))).toBe(true);
  });
  it("distinguishes a Watch note from a phone screenshot with the same transfer id", () => {
    const store = open("mac");
    const common = { id: "one", at };
    saveQuickCapture(store, { ...common, source: "watch", text: "Rückruf" });
    saveQuickCapture(store, { ...common, source: "share", asset: { id: "a".repeat(64), size: 22, mime: "image/png", name: "Screenshot.png" } });
    expect(receipts(store)).toHaveLength(2);
    expect(() => saveQuickCapture(store, { ...common, id: "empty", source: "share" })).toThrow();
    expect(receipts(store)).toHaveLength(2);
  });
});
