// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wechselt der Server, hört der bisherige sofort auf zu transkribieren – auch wenn der neue nie antwortet.
import { expect, it, vi } from "vitest";

const sync = vi.hoisted(() => {
  const state = { value: { url: "https://old.invalid", token: "example-a" } as { url: string; token: string } | undefined, listeners: new Set<() => void>() };
  return { state, set(v: { url: string; token: string } | undefined) { state.value = v; for (const fn of state.listeners) fn(); } };
});
const ready = vi.hoisted(() => vi.fn<(s: { url: string }) => Promise<boolean>>());
vi.mock("../shell/ai.js", () => ({ AI_OPTION: false }));
vi.mock("../shell/storage.js", () => ({
  syncConfig: { get: () => sync.state.value, subscribe: (fn: () => void) => { sync.state.listeners.add(fn); return () => sync.state.listeners.delete(fn); } },
  pendingTranscripts: { get: () => [], set: () => {} }, activeMeetings: { get: () => [], set: () => {} },
  deviceNode: { get: () => "device" }, meetingTranscribePref: { get: () => "always" },
}));
vi.mock("../desktop/localServer.js", () => ({ localServer: () => ({ syncConfig: async () => undefined, subscribe: () => () => {} }) }));
vi.mock("./whisper.js", () => ({ onTranscriptionChanged: () => () => {}, whisperReady: ready, serverWhisper: (s: { url: string }) => ({ id: s.url }) }));
const { createMeetingHost } = await import("./host.js");

it("der alte Transkribierer ist nach dem Wechsel sofort weg, der neue kommt, sobald er bereit ist", async () => {
  ready.mockResolvedValue(true);
  const host = createMeetingHost({ subscribe: () => () => {}, getState: () => ({ ready: false }) } as never);
  host.hasTranscriber!();
  await vi.waitFor(() => expect(host.hasTranscriber!()).toBe(true));
  let answer: (ok: boolean) => void = () => {};
  ready.mockImplementation(() => new Promise((r) => { answer = r; }));
  sync.set({ url: "https://new.invalid", token: "example-b" });
  expect(host.hasTranscriber!()).toBe(false);
  await vi.waitFor(() => expect(ready.mock.lastCall?.[0].url).toBe("https://new.invalid"));
  expect(host.hasTranscriber!()).toBe(false);
  answer(true);
  await vi.waitFor(() => expect(host.hasTranscriber!()).toBe(true));
  // Getrennt: gleich weg, ohne dass jemand gefragt werden muss.
  sync.set(undefined);
  expect(host.hasTranscriber!()).toBe(false);
});

it("wechselt der Server, während noch gefragt wird, stellt die späte Antwort des alten nichts mehr ein", async () => {
  sync.set({ url: "https://old.invalid", token: "example-a" });
  const answers = new Map<string, (ok: boolean) => void>();
  ready.mockReset();
  ready.mockImplementation((s) => new Promise((r) => { answers.set(s.url, r); }));
  const host = createMeetingHost({ subscribe: () => () => {}, getState: () => ({ ready: false }) } as never);
  host.hasTranscriber!();
  await vi.waitFor(() => expect(answers.has("https://old.invalid")).toBe(true));
  sync.set({ url: "https://new.invalid", token: "example-b" });
  answers.get("https://old.invalid")!(true);
  await new Promise((r) => setTimeout(r, 20));
  expect(host.hasTranscriber!()).toBe(false);
  await vi.waitFor(() => expect(answers.has("https://new.invalid")).toBe(true));
  answers.get("https://new.invalid")!(true);
  await vi.waitFor(() => expect(host.hasTranscriber!()).toBe(true));
});

it("wird während der Frage getrennt, bleibt es ohne Transkribierer", async () => {
  sync.set({ url: "https://old.invalid", token: "example-a" });
  let answer: ((ok: boolean) => void) | undefined;
  ready.mockReset();
  ready.mockImplementation(() => new Promise((r) => { answer = r; }));
  const host = createMeetingHost({ subscribe: () => () => {}, getState: () => ({ ready: false }) } as never);
  host.hasTranscriber!();
  await vi.waitFor(() => expect(answer).toBeDefined());
  sync.set(undefined);
  answer!(true);
  await new Promise((r) => setTimeout(r, 20));
  expect(host.hasTranscriber!()).toBe(false);
});
