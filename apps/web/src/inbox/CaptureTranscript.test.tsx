// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { derivedID, meetingTranscript, MemoryPersistence, WorkspaceStore } from "@based/core";
import { getRecord, NOTIFICATION_TYPE, saveQuickCapture, type NotificationData } from "@based/brain";
import { FixedTranscriber, MeetingRecorder } from "@based/brain/meeting";
import type { StoreClient } from "../worker/client.js";
import { captureMeeting } from "./captureMeeting.js";
import { syncConfig } from "../shell/storage.js";
import { CaptureTranscript, ideaHint, IdeaStatus } from "./CaptureTranscript.js";

const mock = vi.hoisted(() => ({ host: vi.fn() }));
vi.mock("../editorSlot.js", () => ({ meetingHost: mock.host }));

it("opens the Watch capture without uploading it, then transcribes only after confirmation", async () => {
  const store = new WorkspaceStore({ node: "watch", persistence: new MemoryPersistence() });
  const asset = { id: "b".repeat(64), name: "Watch.m4a", size: 16, mime: "audio/mp4" };
  saveQuickCapture(store, { source: "watch", id: "test", duration: 10, at: Date.now(), asset });
  const id = derivedID("capture-inbox-v1", "watch", "test");
  const data = getRecord<NotificationData>(store, NOTIFICATION_TYPE, id)!.data;
  const meeting = captureMeeting(store, data)!;
  expect(meeting.hasTranscript).toBe(false);
  expect(captureMeeting(store, { ...data, captureFile: { ...asset, id: "c".repeat(64) } })).toBeUndefined();

  const engine = new FixedTranscriber([{ start: 1, end: 2, text: "Please pick a photo." }]);
  const transcribe = vi.spyOn(engine, "final");
  const loadAudio = vi.fn(async () => new Uint8Array([1]));
  const recorder = new MeetingRecorder({ tickMs: 0, capture: vi.fn(), saveAudio: vi.fn(), transcriber: () => engine, loadAudio });
  const status = { processing: [] };
  mock.host.mockReturnValue({
    getState: () => status, subscribe: () => () => {}, hasTranscriber: () => true,
    transcribeNow: (s: WorkspaceStore, m: string) => recorder.finalize(s, m, { force: true }),
  });
  const client = { openPage: async () => ({ store, close: vi.fn() }) } as unknown as StoreClient;
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  try {
    flushSync(() => root.render(<CaptureTranscript client={client} data={data} onSetup={vi.fn()} />));
    await vi.waitFor(() => expect(element.querySelector("button")).toBeTruthy());
    flushSync(() => element.querySelector("button")!.click());
    expect(loadAudio).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
    const confirm = [...document.querySelectorAll("dialog button")].find(button => button.textContent?.trim() === "Transcribe") as HTMLButtonElement;
    flushSync(() => confirm.click());
    await vi.waitFor(() => expect(element.textContent).toContain("Transcript saved"));
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(meetingTranscript(store, meeting.id)[0]?.t).toBe("Please pick a photo.");
  } finally {
    root.unmount();
    element.remove();
    Object.assign(proto, { showModal, close });
  }
});

it("says why an idea that no server picked up stays in Inbox (Abnahme Runde 2, A5)", () => {
  const store = new WorkspaceStore({ node: "inbox", persistence: new MemoryPersistence() });
  const at = Date.UTC(2026, 11, 22, 9);
  saveQuickCapture(store, { source: "inbox", id: "hint", at, text: "Loyalty card" });
  const data = getRecord<NotificationData>(store, NOTIFICATION_TYPE, derivedID("capture-inbox-v1", "inbox", "hint"))!.data;
  expect(ideaHint(data, false, undefined)?.text).toContain("Connect one under Sync & server");
  expect(ideaHint(data, true, undefined)).toBeUndefined();
  expect(ideaHint(data, true, { enabled: false })).toEqual({ text: "Automatic filing is off, so this stays in Inbox.", setup: true });
  expect(ideaHint(data, true, { enabled: true, available: false })?.text).toContain("no subscription connected");
  expect(ideaHint(data, true, { enabled: true, available: true, since: at + 1 })?.text).toContain("before idea filing was turned on");
  expect(ideaHint(data, true, { enabled: true, available: true, since: at - 1 })?.text).toBe("Waiting for your server to develop it.");
  // Once the server has a run for it, its own reason is shown instead; a filed or dismissed idea needs no hint.
  expect(ideaHint({ ...data, captureIdea: { status: "waiting", runID: "r", reason: "Daily idea limit reached." } }, true, { enabled: true })).toBeUndefined();
  expect(ideaHint({ ...data, captureIdea: { status: "filed", runID: "r", pageID: "p" } }, true, { enabled: false })).toBeUndefined();
  expect(ideaHint({ ...data, state: "done" }, true, { enabled: false })).toBeUndefined();
});

it("only confirms a full Watch transcript after review, once, in a writable workspace", async () => {
  const store = new WorkspaceStore({ node: "watch", persistence: new MemoryPersistence() });
  const asset = { id: "b".repeat(64), name: "Watch.m4a", size: 16, mime: "audio/mp4" };
  saveQuickCapture(store, { source: "watch", id: "long", at: Date.now(), asset });
  const id = derivedID("capture-inbox-v1", "watch", "long");
  const data = getRecord<NotificationData>(store, NOTIFICATION_TYPE, id)!.data;
  data.captureIdea = { status: "waiting", runID: "run", stage: "transcribed", transcriptVersion: "version1" };
  const server = { url: "https://example.test", token: "test" };
  const target = vi.spyOn(syncConfig, "get").mockReturnValue(server);
  const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ accepted: true }));
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  const show = (writable: boolean) => flushSync(() => root.render(<IdeaStatus id={id} data={data} writable={writable} revision={1} />));
  try {
    show(false);
    expect(element.querySelector("button")).toBeNull();
    show(true);
    expect(element.textContent).toContain("Send full transcript");
    flushSync(() => element.querySelector("button")!.click());
    expect(post).not.toHaveBeenCalled();
    expect(document.querySelector("dialog")?.textContent).toContain("subscription");
    const button = [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(b => b.textContent?.trim() === "Send full transcript")!;
    flushSync(() => { button.click(); button.click(); });
    await vi.waitFor(() => expect(element.textContent).toContain("Requested"));
    expect(post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(post.mock.calls[0]?.[1]?.body))).toEqual({ retry: id, transcriptVersion: "version1" });
  } finally {
    root.unmount();
    element.remove();
    post.mockRestore();
    target.mockRestore();
    Object.assign(proto, { showModal, close });
  }
});
