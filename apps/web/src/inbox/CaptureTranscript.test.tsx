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
import { CaptureTranscript } from "./CaptureTranscript.js";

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
