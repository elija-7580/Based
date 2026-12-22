// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, plainText, trashPages, VOICE_NOTES_PAGE_ID, WorkspaceStore } from "@based/core";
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
  it("names a Watch recording like a voice note, so the transcript can rename it", () => {
    const store = open("phone");
    const asset = { id: "b".repeat(64), size: 4800, mime: "audio/mp4", name: "Watch recording.m4a" };
    const page = saveQuickCapture(store, { id: "watch-audio", at, source: "watch", duration: 3, asset });
    const title = store.blocks.get(page)?.text;
    expect(title).toMatch(/^Voice note — /);
    const [meeting] = store.children("b:" + page);
    expect(store.blocks.get(meeting!)).toMatchObject({ type: "meeting", text: title, props: { meeting: { voiceNote: true, status: "done" } } });
    expect(receipts(store).at(-1)).toMatchObject({ data: { title, captureFile: asset, body: "Voice note · Apple Watch" } });
    // Eine geteilte Audiodatei mit eigenem Namen behält ihn.
    const shared = saveQuickCapture(store, { id: "memo", at, source: "share", duration: 3, asset: { ...asset, id: "c".repeat(64), name: "Interview Anna.m4a" } });
    expect(store.blocks.get(shared)?.text).toBe("Interview Anna.m4a");
  });
});
// Abnahme Runde 2 (22.12.2026): Sprachnotizen haben einen festen Ort statt je einer Seite oben in der Seitenleiste.
describe("Voice notes have one place", () => {
  const voice = (id: string, n = 1) => ({ id, at: at + n, source: "inbox" as const, duration: 2,
    asset: { id: String(n).repeat(64), name: "Voice note · 10:15:00.webm", mime: "audio/webm", size: 900 } });
  it("collects recordings under “Voice notes”, newest first, and leaves other captures where they were", () => {
    const a = open("mac");
    const first = saveQuickCapture(a, voice("one", 1)), second = saveQuickCapture(a, voice("two", 2));
    const text = saveQuickCapture(a, { id: "t", at, source: "inbox", text: "Buy seeds" });
    expect(plainText(a.blocks.get(VOICE_NOTES_PAGE_ID)?.text)).toBe("Voice notes");
    expect(a.children("b:" + VOICE_NOTES_PAGE_ID)).toEqual([second, first]);
    expect(a.children("w")).toContain(text);
    expect(a.children("w")).not.toContain(first);
    // Ein Schritt: Rückgängig nimmt Notiz, Beleg und beim ersten Mal auch die Sammelseite zurück.
    expect(receipts(a)).toHaveLength(3);
  });
  it("two devices that record before syncing end up with one “Voice notes” page", () => {
    const a = open("mac"), b = open("phone");
    const one = saveQuickCapture(a, voice("one", 1)), two = saveQuickCapture(b, voice("two", 2));
    a.applyRemote(b.allRecords());
    b.applyRemote(a.allRecords());
    for (const store of [a, b]) {
      expect(store.children("w").filter(id => plainText(store.blocks.get(id)?.text) === "Voice notes")).toEqual([VOICE_NOTES_PAGE_ID]);
      expect([...store.children("b:" + VOICE_NOTES_PAGE_ID)].sort()).toEqual([one, two].sort());
    }
  });
  it("deleting the page switches the fixed place off: new notes land at the top level as before", () => {
    const a = open("mac");
    saveQuickCapture(a, voice("one", 1));
    trashPages(a, [VOICE_NOTES_PAGE_ID]);
    const later = saveQuickCapture(a, voice("two", 2));
    expect(a.children("w")).toContain(later);
    expect(a.children("b:" + VOICE_NOTES_PAGE_ID)).not.toContain(later);
  });
});
