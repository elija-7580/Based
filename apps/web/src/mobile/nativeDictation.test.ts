// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { nativeDictation } from "./nativeDictation.js";

const voice = vi.hoisted(() => ({ readyServer: vi.fn(), recordDictation: vi.fn() }));
vi.mock("../components/serverDictation.js", () => voice);

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

function fixture() {
  vi.stubGlobal("MediaRecorder", class {});
  vi.stubGlobal("OfflineAudioContext", class {});
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn() } });
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const server = { local: false, url: "https://example.org/based", token: "private" };
  voice.readyServer.mockResolvedValue(server);
  const stop = vi.fn(), abort = vi.fn();
  voice.recordDictation.mockReturnValue({ stop, abort });
  return { ...nativeDictation(), stop, abort, server };
}

it("only shares the host, then requires the user's choice and the original ticket", async () => {
  const { dictate, stop, server } = fixture();
  expect(await dictate("prepare", "abc")).toBe("example.org");
  await dictate("start", "unrelated");
  expect(voice.recordDictation).not.toHaveBeenCalled();
  const response = dictate("start", "abc");
  await dictate("start", "abc");
  expect(voice.recordDictation).toHaveBeenCalledExactlyOnceWith(server, "auto", expect.any(Object));
  await dictate("finish", "abc");
  expect(stop).toHaveBeenCalledOnce();
  voice.recordDictation.mock.calls[0]![2].finish("Krems. Call Lea.");
  expect(await response).toEqual({ text: "Krems. Call Lea." });
});

it("discards late speech after a conversation change and leaves the new microphone alone", async () => {
  const { dictate, abort } = fixture();
  await dictate("prepare", "first");
  const first = dictate("start", "first");
  await dictate("prepare", "second");
  const second = dictate("start", "second");
  await dictate("cancel", "first");
  voice.recordDictation.mock.calls[0]![2].finish("Late");
  expect(await first).toEqual({});
  expect(abort).toHaveBeenCalledOnce();
  voice.recordDictation.mock.calls[1]![2].finish("Current");
  expect(await second).toEqual({ text: "Current" });
});

it("cancels a delayed check on leaving the screen", async () => {
  const { dictate, cancel, server } = fixture();
  let release!: (value: unknown) => void;
  voice.readyServer.mockReturnValueOnce(new Promise(r => { release = r; }));
  const pending = dictate("prepare", "old");
  cancel();
  release(server);
  expect(await pending).toBeUndefined();
  await dictate("start", "old");
  expect(voice.recordDictation).not.toHaveBeenCalled();
});
