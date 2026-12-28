// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Transkripte, die warten: ein Fehler beim Öffnen trägt sie nicht aus, und ein stummer Server hält keinen Import auf.
import { createMeeting, createPage, meetingInfo, meetingTranscript, MemoryPersistence, updateMeeting, WorkspaceStore } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ list: [] as { page: string; meeting: string }[] }));
const ready = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock("../shell/ai.js", () => ({ AI_OPTION: false }));
vi.mock("../shell/storage.js", () => ({
  syncConfig: { get: () => ({ url: "https://based.invalid", token: "example" }), subscribe: () => () => {} },
  pendingTranscripts: { get: () => queue.list, set: (v: typeof queue.list) => { queue.list = v; } }, activeMeetings: { get: () => [], set: () => {} },
  deviceNode: { get: () => "device" }, meetingTranscribePref: { get: () => "always" },
}));
vi.mock("../desktop/localServer.js", () => ({ localServer: () => ({ syncConfig: async () => undefined, subscribe: () => () => {} }) }));
vi.mock("./whisper.js", () => ({ onTranscriptionChanged: () => () => {}, whisperReady: ready, serverWhisper: () => ({ id: "test", final: async () => ({ segments: [{ id: "1", s: 0, e: 2, t: "Hello" }] }) }) }));
const { createMeetingHost } = await import("./host.js");

let store: WorkspaceStore, page: string, meeting: string, offline: boolean, there: boolean;
const openPage = vi.fn(async () => { if (offline) throw new Error("offline"); return { store, close() {} }; });
const client = {
  subscribe: () => () => {}, getState: () => ({ ready: false }), agents: async () => undefined, settled: async () => {}, openPage,
  calls: async (q: { op: string }) => { if (offline && !there) return undefined; if (q.op === "get" && offline) throw new Error("offline"); return { pageID: page }; },
  assetPut: async () => ({ id: "sound" }), assetGet: async () => ({ ok: true, bytes: new ArrayBuffer(4) }),
} as never;
beforeEach(() => {
  vi.useFakeTimers();
  URL.createObjectURL = () => "blob:a";
  store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  page = createPage(store, { title: "Note" });
  meeting = createMeeting(store, { parent: "b:" + page, title: "Note" });
  offline = false;
  there = true;
  queue.list = [];
  ready.mockReset().mockResolvedValue(true);
  openPage.mockClear();
});
afterEach(() => vi.useRealTimers());
const waiting = () => {
  updateMeeting(store, meeting, (m) => { m.status = "done"; m.transcribePending = true; m.tracks = [{ role: "upload", offset: 0, duration: 2, asset: { id: "sound", name: "a" } }]; });
  queue.list = [{ page, meeting }];
};

it("lässt sich die Seite einmal nicht öffnen, bleibt der Auftrag und wird von selbst nachgeholt (E6-014)", async () => {
  waiting();
  offline = true;
  createMeetingHost(client);
  await vi.advanceTimersByTimeAsync(11_000);
  expect(openPage).toHaveBeenCalledTimes(1);
  expect(queue.list).toHaveLength(1);
  offline = false;
  await vi.advanceTimersByTimeAsync(31_000);
  expect(meetingTranscript(store, meeting).map((s) => s.t)).toEqual(["Hello"]);
  expect(queue.list).toEqual([]);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(openPage).toHaveBeenCalledTimes(2);
});

it("gibt es die Aufnahme nicht mehr, wird sie ausgetragen (E6-014)", async () => {
  waiting();
  offline = true;
  there = false;
  createMeetingHost(client);
  await vi.advanceTimersByTimeAsync(11_000);
  expect(queue.list).toEqual([]);
});

it("antwortet der Server nicht, ist der Ton nach drei Sekunden gesichert und das Transkript folgt (E6-018)", async () => {
  let answer: (ok: boolean) => void = () => {};
  ready.mockImplementation(() => new Promise((r) => { answer = r; }));
  const host = createMeetingHost(client);
  const done = host.importOnPage(page, { data: new Blob(["x"]), mime: "audio/mpeg", duration: 5, name: "a.mp3" });
  await vi.advanceTimersByTimeAsync(3500);
  expect(await done).toBe(true);
  expect(meetingInfo(store, meeting)).toMatchObject({ status: "done", transcribePending: true, tracks: [{ duration: 5 }] });
  answer(true);
  await vi.advanceTimersByTimeAsync(100);
  expect(meetingTranscript(store, meeting).map((s) => s.t)).toEqual(["Hello"]);
  expect(meetingInfo(store, meeting)?.transcribePending).toBeUndefined();
});
