// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Automatisches Stoppen: Antwortet die Hülle nicht, ist der Call nicht zu Ende (Astra E6-030).
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ users: ["us.zoom.xos"] as string[] | undefined, answer: undefined as ((e: { payload: string }) => void) | undefined }));
vi.mock("../desktop.js", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => { if (!shell.users) throw new Error("gone"); return shell.users; } }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async (_: string, fn: (e: { payload: string }) => void) => { shell.answer = fn; return () => undefined; } }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ WebviewWindow: class { static getByLabel = async () => null; } }));
vi.mock("@tauri-apps/api/window", () => ({ currentMonitor: async () => null, primaryMonitor: async () => null }));
const { startMeetingDetection } = await import("./detect.js");

beforeEach(() => { vi.useFakeTimers(); shell.users = ["us.zoom.xos"]; });
afterEach(() => vi.useRealTimers());
const ticks = (n: number) => vi.advanceTimersByTimeAsync(n * 3000);

it("drei Fehler beenden nichts, drei echte Antworten ohne Zoom genau einmal; langsames Starten zählt nicht mit", async () => {
  let recording = false;
  const ended = vi.fn();
  const stop = startMeetingDetection({ enabled: () => true, recording: () => recording, onStart: () => {}, onCallEnded: ended });
  await vi.waitFor(() => expect(shell.answer).toBeTruthy());
  await ticks(2);
  shell.answer!({ payload: "start" });
  await ticks(3); // die Frage nach dem Mikrofon steht noch
  recording = true;
  shell.users = undefined;
  await ticks(5);
  expect(ended).not.toHaveBeenCalled();
  shell.users = [];
  await ticks(2);
  expect(ended).not.toHaveBeenCalled();
  await ticks(1);
  expect(ended).toHaveBeenCalledExactlyOnceWith("Zoom");
  await ticks(4);
  expect(ended).toHaveBeenCalledTimes(1);
  stop();
});

it("Astra E18-023: endet das Gespräch, bevor die Aufnahme läuft, meldet es das auch", async () => {
  const ended = vi.fn();
  shell.answer = undefined;
  const stop = startMeetingDetection({ enabled: () => true, recording: () => false, onStart: () => {}, onCallEnded: ended });
  await vi.waitFor(() => expect(shell.answer).toBeTruthy());
  await ticks(2);
  shell.answer!({ payload: "start" });
  shell.users = [];
  await ticks(4);
  expect(ended).toHaveBeenCalledExactlyOnceWith("Zoom");
  stop();
});
