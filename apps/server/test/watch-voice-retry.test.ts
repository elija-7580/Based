// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRecord, NOTIFICATION_TYPE, saveQuickCapture, ScriptedEngine, type NotificationData } from "@based/brain";
import { createPage, derivedID, meetingInfo, meetingTranscript, replaceTranscript, updateMeeting } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { AssetStore } from "../src/assets.js";
import { silentLogger } from "../src/log.js";
import { registerCaptureIdeas } from "../src/capture-ideas.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { Router, type RouteContext } from "../src/router.js";
import { findFfmpeg, registerTranscribeRoutes } from "../src/transcribe.js";
import { registerVoiceTranscripts } from "../src/voice-transcripts.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const close of cleanup.splice(0).reverse()) close();
});

async function watchNote(failures: number, empty = false, phoneError?: string) {
  const dir = mkdtempSync(join(tmpdir(), "based-watch-retry-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = openNodeDatabase(":memory:");
  cleanup.push(() => db.close());
  const { store } = openWorkspace(db);
  const assets = new AssetStore(dir);
  const bytes = Buffer.from("watch recording");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const page = saveQuickCapture(store, { source: "watch", id: "memo", at: Date.now(), duration: 6,
    asset: { id: hash, name: "Watch recording.m4a", mime: "audio/mp4", size: bytes.length } });
  const meeting = store.children("b:" + page)[0]!;
  if (phoneError) updateMeeting(store, meeting, m => { m.error = phoneError; }, { name: "Phone error", undoable: false });
  const transcribe = vi.fn(async () => {
    if (failures-- > 0) throw new Error("temporary failure");
    if (empty) { empty = false; return []; }
    return [{ start: 0, end: 3, text: "Budget für Atlas prüfen." }, { start: 3, end: 6, text: "Call Sam on Friday." }];
  });
  const service = registerVoiceTranscripts({ db, store, assets, background: true, graceMs: 0, retryMs: 100,
    log: silentLogger, transcribe: async () => transcribe });
  cleanup.push(service.stop);
  // The receipt is visible before the phone finishes the upload.
  await assets.write(hash, 0, bytes.length, bytes);
  expect(transcribe).not.toHaveBeenCalled();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  service.onAsset(hash);
  service.onAsset(hash);
  await vi.advanceTimersByTimeAsync(0);
  expect(transcribe).toHaveBeenCalledTimes(1);
  return { store, meeting, transcribe, service, assets, db, stop: service.stop, text: () => meetingTranscript(store, meeting).map(s => s.t) };
}

it("recovers a Watch recording without reopening the phone or restarting the server", async () => {
  const note = await watchNote(1);
  await vi.advanceTimersByTimeAsync(99);
  expect(note.text()).toEqual([]);
  expect(note.transcribe).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(note.text()).toEqual(["Budget für Atlas prüfen.", "Call Sam on Friday."]);
  expect(note.transcribe).toHaveBeenCalledTimes(2);
});

it("stops after three failed attempts", async () => {
  const note = await watchNote(Infinity);
  await vi.advanceTimersByTimeAsync(2000);
  expect(note.transcribe).toHaveBeenCalledTimes(3);
  expect(note.text()).toEqual([]);
});

it.each(["failed", "empty", "persistent failure", "late phone transcript", "phone error", "phone error then late transcript"])("handles %s during an explicit Inbox retry of the original Watch recording", async (failure) => {
  const phoneError = failure.startsWith("phone error") ? "Transcription failed: phone unavailable" : undefined;
  const { store, meeting, db, assets, service, transcribe, text } = await watchNote(
    failure === "empty" ? 0 : failure === "failed" ? 3 : Infinity, failure === "empty", phoneError);
  const router = new Router({ log: silentLogger, token: "test-only" });
  const engine = Object.assign(new ScriptedEngine({ script: [{ event: { type: "result", text: "Call Sam on Friday.", isError: false } }] }), { modelRef: "chatgpt/auto" });
  const now = () => Date.now() - 1000;
  const ideas = registerCaptureIdeas(router, { store, db, now, assets, background: true, voice: service,
    engine: () => engine, ledger: new EffectLedger(db, now), transcribe: undefined, onError: () => { throw new Error("filing"); } });
  cleanup.push(ideas.stop);
  const post = async (value: object) => {
    const route = router.routes.find(r => r.method === "POST" && r.path === "/agents/v1/capture-ideas")!;
    return (await route.handler({ body: Buffer.from(JSON.stringify(value)) } as RouteContext))?.status;
  };
  const parentID = createPage(store, { title: "Notes" });
  const voiceParentID = createPage(store, { title: "Voice" });
  expect(await post({ enabled: true, parentID, voiceParentID, model: engine.modelRef })).toBe(200);
  const id = derivedID("capture-inbox-v1", "watch", "memo");
  const receipt = () => getRecord<NotificationData>(store, NOTIFICATION_TYPE, id)?.data.captureIdea;
  await vi.advanceTimersByTimeAsync(2000);
  const limit = failure === "empty" ? 1 : 3;
  expect(transcribe).toHaveBeenCalledTimes(limit);
  expect(receipt()?.status).toBe("failed");
  expect(receipt()?.reason).toContain(failure === "empty" ? "No speech" : "three attempts");
  expect(meetingInfo(store, meeting)?.error).toBe(phoneError ?? receipt()?.reason);
  expect(engine.requests).toHaveLength(0);
  const late = failure === "late phone transcript" || failure === "phone error then late transcript";
  if (late) {
    replaceTranscript(store, meeting, [{ id: "phone", s: 0, e: 6, t: "Call Sam on Friday." }]);
  }
  expect(await post({ retry: id })).toBe(200);
  await vi.advanceTimersByTimeAsync(2000);
  if (phoneError) expect(meetingInfo(store, meeting)?.error).toBe(phoneError);
  if (failure === "persistent failure" || failure === "phone error") {
    expect(transcribe).toHaveBeenCalledTimes(6);
    expect(receipt()?.status).toBe("failed");
    expect(engine.requests).toHaveLength(0);
    return;
  }
  expect(transcribe).toHaveBeenCalledTimes(limit + (late ? 0 : 1));
  expect(meetingInfo(store, meeting)?.error).toBe(phoneError);
  expect(text()).toContain("Call Sam on Friday.");
  expect(receipt()?.status).toBe("filed");
  expect(await post({ retry: id })).toBe(409);
  expect(engine.requests).toHaveLength(1);
  expect(store.children("b:" + voiceParentID)).toHaveLength(1);
});

it("keeps the transcript delivered by the phone while waiting to retry", async () => {
  const note = await watchNote(1);
  replaceTranscript(note.store, note.meeting, [{ id: "phone", s: 0, e: 6, t: "Chiamare Marco venerdì." }]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(note.transcribe).toHaveBeenCalledTimes(1);
  expect(note.text()).toEqual(["Chiamare Marco venerdì."]);
});

it("cancels a scheduled retry at shutdown", async () => {
  const note = await watchNote(1);
  note.stop();
  await vi.advanceTimersByTimeAsync(2000);
  expect(note.transcribe).toHaveBeenCalledTimes(1);
});

const ffmpeg = findFfmpeg(process.env.PATH);
it.skipIf(!ffmpeg)("decodes Watch AAC and asks Whisper for automatic language detection without translation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-watch-language-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "watch.m4a"), bin = join(dir, "whisper-cli"), model = join(dir, "model");
  execFileSync(ffmpeg!, ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
    "-ac", "1", "-ar", "32000", "-c:a", "aac", path]);
  writeFileSync(model, "fixture");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[args.indexOf("-l") + 1] !== "auto" || args.includes("-tr") || args.includes("--translate")) process.exit(1);
const wav = fs.readFileSync(args[args.indexOf("-f") + 1]);
if (wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(22) !== 1) process.exit(1);
fs.writeFileSync(args[args.indexOf("-of") + 1] + ".json", JSON.stringify({ transcription: [
  { text: "Projet Atlas.", offsets: { from: 0, to: 1000 } },
  { text: "Budget bis Freitag prüfen.", offsets: { from: 1000, to: 3000 } }
] }));`, { mode: 0o700 });
  const router = new Router({ token: "test-only", log: silentLogger });
  const ready = registerTranscribeRoutes(router, { ffmpeg: ffmpeg!, bin, model }, silentLogger);
  const transcribe = await ready();
  expect(await transcribe!({ path })).toEqual([
    { start: 0, end: 1, text: "Projet Atlas." },
    { start: 1, end: 3, text: "Budget bis Freitag prüfen." },
  ]);
});
