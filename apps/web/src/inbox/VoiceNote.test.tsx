// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { CaptureOptions } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const device = vi.hoisted(() => ({ opts: undefined as CaptureOptions | undefined, lost: undefined as (() => void) | undefined, stop: vi.fn(), refuse: false }));
vi.mock("../meeting/capture.js", () => ({ startBrowserCapture: async (opts: CaptureOptions) => {
  if (device.refuse) throw new Error("denied");
  device.opts = opts;
  return { roles: ["microphone"], pause() {}, resume() {}, elapsed: () => 3, stop: device.stop };
} }));
vi.mock("../capture/recordingJournal.js", async (original) => ({ ...await original<object>(),
  journalRecording: (...args: unknown[]) => { device.lost = args[4] as () => void; return { append() {}, close: async () => {}, discard: async () => {} }; } }));
const saved = vi.hoisted(() => ({ prepare: vi.fn(async (_: unknown, x: object) => x) }));
vi.mock("./capture.js", () => ({ prepareCapture: saved.prepare, transcribeCapture: () => {} }));
const { toggleVoiceNote, VoiceNote } = await import("./VoiceNote.js");

it("warns when the recording is only in memory, and saves what it has when the microphone goes away", async () => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  device.stop.mockResolvedValue([{ role: "microphone", data: new Blob(["a"]), mime: "audio/webm", duration: 3, name: "microphone.webm" }]);
  const showNotice = vi.fn(), onSaved = vi.fn();
  const client = { showNotice, agents: async () => "page" };
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  flushSync(() => root.render(<VoiceNote client={client as never} enabled recover={false} onSaved={onSaved} />));
  toggleVoiceNote();
  await vi.waitFor(() => expect(device.opts).toBeDefined());
  await vi.waitFor(() => expect(document.body.textContent).not.toContain("Waiting for microphone"));
  expect(document.body.textContent).not.toContain("only in memory");
  device.lost!();
  await vi.waitFor(() => expect(document.body.textContent).toContain("only in memory"));
  device.opts!.onEnded!();
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith("page"));
  expect(showNotice).toHaveBeenCalledWith("The microphone was disconnected, so the recording stopped.");
  expect(saved.prepare.mock.calls[0]![1]).toMatchObject({ duration: 3 });
  root.unmount();
});

it("offers to try again when the microphone was refused", async () => {
  device.refuse = true;
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  flushSync(() => root.render(<VoiceNote client={{} as never} enabled recover={false} onSaved={() => undefined} />));
  toggleVoiceNote();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Microphone unavailable"));
  device.refuse = false;
  device.opts = undefined;
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click();
  await vi.waitFor(() => expect(device.opts).toBeDefined());
  await vi.waitFor(() => expect(document.body.textContent).not.toContain("Microphone unavailable"));
  root.unmount();
});
