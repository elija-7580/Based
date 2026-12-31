// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { alternativeServer, dictationLanguage, readyServer, recordDictation, rememberLanguage } from "./serverDictation.js";

const server = { url: "https://based.example", token: "fixture", local: false };
const local = { ...server, url: "http://127.0.0.1:5000", local: true };
const connection = vi.hoisted(() => ({ get: vi.fn(), subscribe: vi.fn(), guest: false }));
vi.mock("../shell/storage.js", () => ({ syncConfig: connection }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => connection.guest }));
vi.mock("../meeting/servers.js", () => ({ transcriptionServers: async () => [local, server] }));

// The composer probes Whisper before capturing. Load the same chunk before installing per-test fetch mocks.
beforeAll(async () => { await import("../meeting/whisper.js"); });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  connection.guest = false;
});

function setup(deferStart = false) {
  const stop = vi.fn();
  const start = vi.fn();
  let started: (() => void) | undefined;
  const finish = vi.fn(), preview = vi.fn();
  const samples = new Float32Array(32000).fill(0.25);
  const track = Object.assign(new EventTarget(), { stop });
  const stream = { getTracks: () => [track] };
  const mic = vi.fn(async () => stream);
  const unsubscribe = vi.fn();
  connection.get.mockReturnValue(server);
  connection.subscribe.mockReturnValue(unsubscribe);
  const post = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ transcription: [
    { text: "Projekt Atlas.", offsets: { from: 0, to: 1000 } }, { text: "Call Lea.", offsets: { from: 1000, to: 2000 } },
  ] }));
  vi.stubGlobal("fetch", post);
  vi.stubGlobal("navigator", { language: "en-US", mediaDevices: { getUserMedia: mic } });
  vi.stubGlobal("OfflineAudioContext", class {
    async decodeAudioData() { return { numberOfChannels: 1, sampleRate: 16000, getChannelData: () => samples }; }
  });
  vi.stubGlobal("MediaRecorder", class {
    state = "recording";
    onstart?: () => void;
    start() {
      start();
      started = this.onstart;
      if (!deferStart) started?.();
    }
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    stop() {
      this.state = "inactive";
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob(["last words"]) });
        this.onstop?.();
      });
    }
  });
  return { stop, start, started: () => started?.(), finish, preview, mic, stream, track, post, unsubscribe, samples };
}

it.each([["auto", "auto"], ["de-AT", "de"], ["de-CH", "de"], ["it", "it"]])("records in %s independently of the UI and waits for the final audio event", async (language, iso) => {
  const events = setup();
  const capture = recordDictation(server, language!, events);
  await vi.waitFor(() => expect(events.start).toHaveBeenCalledOnce());
  expect(events.post).not.toHaveBeenCalled();
  capture.stop();
  capture.stop();
  await vi.waitFor(() => expect(events.finish).toHaveBeenCalledExactlyOnceWith("Projekt Atlas. Call Lea.", undefined));
  expect(events.post).toHaveBeenCalledOnce();
  const [url, init] = events.post.mock.calls[0]!;
  expect(url).toBe(server.url + "/local/transcribe?language=" + iso);
  expect(init.redirect).toBe("error");
  expect((init.body as Uint8Array).length).toBe(64_044);
  expect(events.stop).toHaveBeenCalledOnce();
  expect(events.unsubscribe).toHaveBeenCalledOnce();
});

it("releases a late microphone grant after changing chat, without uploading", async () => {
  const events = setup();
  const capture = recordDictation(server, "auto", events);
  capture.abort();
  await vi.waitFor(() => expect(events.stop).toHaveBeenCalledOnce());
  expect(events.start).not.toHaveBeenCalled();
  expect(events.post).not.toHaveBeenCalled();
  expect(events.finish).not.toHaveBeenCalled();
});

it.each(["stop", "abort"] as const)("waits for the recorder's start event and ignores one arriving after %s during setup", async action => {
  const events = setup(true);
  const capture = recordDictation(server, "en", events);
  await vi.waitFor(() => expect(events.start).toHaveBeenCalledOnce());
  expect(events.preview).not.toHaveBeenCalled();
  capture[action]();
  events.started();
  if (action === "stop") expect(events.finish).toHaveBeenCalledExactlyOnceWith("", undefined);
  else expect(events.finish).not.toHaveBeenCalled();
  expect(events.stop).toHaveBeenCalledOnce();
  expect(events.preview).not.toHaveBeenCalled();
  expect(events.post).not.toHaveBeenCalled();
});

it("reports a disconnected microphone, releases it without upload and asks the system for a fresh input next time", async () => {
  const events = setup();
  const capture = recordDictation(server, "en", events);
  await vi.waitFor(() => expect(events.preview).toHaveBeenCalledOnce());
  events.track.dispatchEvent(new Event("ended"));
  expect(events.finish).toHaveBeenCalledExactlyOnceWith("", expect.stringContaining("microphone"));
  capture.stop();
  expect(events.stop).toHaveBeenCalledOnce();
  expect(events.post).not.toHaveBeenCalled();
  const next = Object.assign(new EventTarget(), { stop: vi.fn() });
  events.mic.mockResolvedValueOnce({ getTracks: () => [next] });
  const second = recordDictation(server, "de-AT", events);
  await vi.waitFor(() => expect(events.preview).toHaveBeenCalledTimes(2));
  events.track.dispatchEvent(new Event("ended"));
  expect(next.stop).not.toHaveBeenCalled();
  second.abort();
  expect(next.stop).toHaveBeenCalledOnce();
});

it("does not show a live meter, start or upload when the system refuses permission", async () => {
  const events = setup();
  events.mic.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
  recordDictation(server, "auto", events);
  await vi.waitFor(() => expect(events.finish).toHaveBeenCalledExactlyOnceWith("", expect.stringContaining("Allow microphone")));
  expect(events.preview).not.toHaveBeenCalled();
  expect(events.start).not.toHaveBeenCalled();
  expect(events.post).not.toHaveBeenCalled();
});

it("drops audio if the selected server changes during recording", async () => {
  const events = setup();
  const capture = recordDictation(server, "auto", events);
  await vi.waitFor(() => expect(events.start).toHaveBeenCalledOnce());
  connection.get.mockReturnValue({ ...server, token: "different" });
  connection.subscribe.mock.calls.at(-1)![0]();
  capture.stop();
  expect(events.stop).toHaveBeenCalledOnce();
  expect(events.finish).toHaveBeenCalledExactlyOnceWith("", expect.stringContaining("changed"));
  expect(events.post).not.toHaveBeenCalled();
});

it("aborts an upload on cancel and ignores a late response", async () => {
  const events = setup();
  let resolve!: (value: Response) => void;
  events.post.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  const capture = recordDictation(server, "auto", events);
  await vi.waitFor(() => expect(events.start).toHaveBeenCalledOnce());
  capture.stop();
  await vi.waitFor(() => expect(events.post).toHaveBeenCalledOnce());
  capture.abort();
  expect(events.post.mock.calls[0]![1].signal?.aborted).toBe(true);
  resolve(Response.json({ transcription: [{ text: "Late" }] }));
  await new Promise(r => setTimeout(r, 0));
  expect(events.finish).not.toHaveBeenCalled();
});

it("offers the Mac first and does not probe any owner server for a guest", async () => {
  const events = setup();
  events.post.mockResolvedValueOnce(Response.json({ ready: true }));
  expect(await readyServer(new AbortController().signal)).toEqual(local);
  connection.guest = true;
  expect(await readyServer(new AbortController().signal)).toBeUndefined();
  expect(events.post).toHaveBeenCalledOnce();
  expect(events.mic).not.toHaveBeenCalled();
});

it("persists only the language and rejects invalid stored choices", () => {
  const data = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v) });
  expect(dictationLanguage()).toBe("auto");
  rememberLanguage("de-AT");
  expect(dictationLanguage()).toBe("de-AT");
  expect([...data.values()]).toEqual(["de-AT"]);
  rememberLanguage("unsupported");
  expect(dictationLanguage()).toBe("auto");
});

it("checks only the chosen server and rejects a stale choice without falling back", async () => {
  const events = setup();
  const signal = new AbortController().signal;
  expect(alternativeServer(local)).toEqual(server);
  events.post.mockResolvedValueOnce(Response.json({ ready: false }));
  expect(await readyServer(signal, server)).toBeUndefined();
  expect(events.post).toHaveBeenCalledOnce();
  expect(events.post.mock.calls[0]![0]).toBe(server.url + "/local/transcribe");
  expect(await readyServer(signal, { ...local, token: "old" })).toBeUndefined();
  connection.get.mockReturnValue({ ...server, token: "changed" });
  expect(await readyServer(signal, server)).toBeUndefined();
  expect(events.post).toHaveBeenCalledOnce();
  connection.get.mockReturnValue({ ...local, url: local.url + "/" });
  expect(alternativeServer(local)).toBeUndefined();
  connection.guest = true;
  expect(alternativeServer(local)).toBeUndefined();
  expect(events.mic).not.toHaveBeenCalled();
});

it.each([["server", server], ["local", local]] as const)("rechecks only the saved %s service using its current connection", async (service, target) => {
  const events = setup();
  events.post.mockResolvedValueOnce(Response.json({ ready: true }));
  expect(await readyServer(new AbortController().signal, service)).toEqual(target);
  expect(events.post).toHaveBeenCalledTimes(1);
  expect(events.post.mock.calls[0]![0]).toBe(target.url + "/local/transcribe");
  expect(events.mic).not.toHaveBeenCalled();
});

it("does not upload silence or insert a hallucinated result", async () => {
  const events = setup();
  events.samples.fill(0);
  const run = recordDictation(local, "auto", events);
  await vi.waitFor(() => expect(events.preview).toHaveBeenCalledWith("Listening…", events.stream));
  run.stop();
  await vi.waitFor(() => expect(events.finish).toHaveBeenCalledWith("", expect.stringContaining("No speech")));
  expect(events.post).not.toHaveBeenCalled();
});

it("keeps capturing past five minutes and signals the processing phase at the visible limit", async () => {
  const events = { ...setup(), transcribing: vi.fn() };
  vi.useFakeTimers();
  try {
    const run = recordDictation(server, "auto", events);
    await vi.advanceTimersByTimeAsync(301_000);
    expect(events.start).toHaveBeenCalledOnce();
    expect(events.stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(599_000);
    expect(events.stop).toHaveBeenCalledOnce();
    expect(events.transcribing).toHaveBeenCalledOnce();
    run.abort();
  } finally { vi.useRealTimers(); }
});
