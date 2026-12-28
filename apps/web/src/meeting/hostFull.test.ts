// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Volle Platte: weder der Workspace noch der Mitschnitt nimmt den Ton. Die Aufnahme bleibt dann in diesem Fenster, der
// Block sagt es und lässt sie speichern oder herunterladen, statt zu behaupten, das Gerät habe sie.
import { createMeeting, createPage, meetingInfo, MemoryPersistence, WorkspaceStore } from "@based/core";
import { beforeEach, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("../shell/ai.js", () => ({ AI_OPTION: false }));
vi.mock("../shell/download.js", () => ({ download: files.download }));
vi.mock("../shell/storage.js", async (original) => ({ ...(await original<object>()), deviceNode: { get: () => "device" } }));
vi.mock("../desktop/localServer.js", () => ({ localServer: () => ({ syncConfig: async () => undefined, subscribe: () => () => {} }) }));
vi.mock("./capture.js", () => ({
  canRecordAudio: () => true, canCaptureSystemAudio: () => false,
  startBrowserCapture: async (opts: { onChunk(c: object): void }) => {
    const data = new Blob(["sound"], { type: "audio/webm" });
    opts.onChunk({ role: "microphone", start: 0, end: 5, data, mime: "audio/webm" });
    return { roles: ["microphone"], elapsed: () => 5, pause() {}, resume() {}, stop: async () => [{ role: "microphone", name: "microphone.webm", data, mime: "audio/webm", duration: 5 }] };
  },
}));
const { createMeetingHost } = await import("./host.js");

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  vi.stubGlobal("navigator", { locks: { request: async (_: string, a: unknown, b?: unknown) => await ((b ?? a) as (l: object) => unknown)({}) } });
  vi.stubGlobal("indexedDB", { databases: async () => [], open: () => {
    const req = { error: new DOMException("full", "QuotaExceededError"), onerror: undefined as (() => void) | undefined };
    setTimeout(() => req.onerror?.());
    return req;
  } });
});

it("nimmt die Platte nichts mehr an, bleibt die Aufnahme im Fenster, bis sie gespeichert ist", async () => {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const id = createMeeting(store, { parent: "b:" + createPage(store, { title: "Notes" }), title: "Call" });
  let full = true;
  const host = createMeetingHost({
    subscribe: () => () => {}, getState: () => ({ ready: true }), settled: async () => {}, agents: async () => {},
    openPage: async () => ({ store, close() {}, lastError: undefined }),
    assetPut: async () => { if (full) throw new Error("No space available for this operation"); return { id: "a".repeat(64) }; },
  } as never);
  await host.start(store, id, { systemAudio: false });
  await host.stop();
  expect(host.errorFor(id)).toContain("only in this window");
  expect(host.errorFor(id)).not.toContain("keeps it on this device");
  // Der Satz steht auch in der App, dort gibt es keinen Download.
  expect(host.errorFor(id)).not.toContain("download");
  expect(host.getState().unsaved).toEqual([id]);

  await host.downloadUnsaved!(id);
  expect(files.download).toHaveBeenCalledWith(expect.objectContaining({ name: "microphone.webm", data: new TextEncoder().encode("sound") }));

  await host.saveAgain!(id);
  expect(host.getState().unsaved).toEqual([id]);
  expect(meetingInfo(store, id)?.error).toBeUndefined();

  full = false;
  await host.saveAgain!(id);
  expect(host.getState().unsaved).toEqual([]);
  expect(host.errorFor(id)).toBeUndefined();
  expect(meetingInfo(store, id)?.tracks).toMatchObject([{ role: "microphone", offset: 0, duration: 5, asset: { id: "a".repeat(64) } }]);
});
