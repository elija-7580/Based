// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { meetingInfo, meetingTranscript, plainText, replaceTranscript, VOICE_NOTES_PAGE_ID } from "@based/core";
import { saveQuickCapture } from "@based/brain";
import { silentLogger } from "../src/log.js";
import { audioContainer, findFfmpeg, registerTranscribeRoutes } from "../src/transcribe.js";
import { auth, get, post, startApp } from "./helpers.js";

const ffmpeg = findFfmpeg(process.env.PATH);

/** whisper-cli nachgestellt: prüft, dass eine WAV 16 kHz mono ankommt, und antwortet mit festem Text je Stück. */
function fakeWhisper(dir: string) {
  const bin = join(dir, "whisper-cli"), model = join(dir, "model");
  writeFileSync(model, "fixture");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const arg = flag => process.argv[process.argv.indexOf(flag) + 1];
const wav = fs.readFileSync(arg("-f"));
if (wav.toString("latin1", 0, 4) !== "RIFF" || wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(22) !== 1 || wav.length < 30000) process.exit(1);
fs.appendFileSync(${JSON.stringify(join(dir, "calls"))}, String(wav.length) + "\\n");
fs.writeFileSync(arg("-of") + ".json", JSON.stringify({ transcription: [
  { text: "Hofladen am Samstag öffnen.", offsets: { from: 0, to: 1500 } }
] }));`, { mode: 0o700 });
  return { bin, model };
}

function tone(dir: string, name: string, seconds: number, args: string[]) {
  const file = join(dir, name);
  execFileSync(ffmpeg!, ["-v", "error", "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, ...args, "-y", file]);
  const data = readFileSync(file);
  return { data, hash: createHash("sha256").update(data).digest("hex") };
}

describe("audioContainer", () => {
  it("recognizes recordings by their first bytes and nothing else", () => {
    const bytes = (...b: number[]) => Uint8Array.from([...b, ...new Array(16).fill(0)]);
    expect(audioContainer(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe("matroska");
    expect(audioContainer(Uint8Array.from([0, 0, 0, 0x1c, ...Buffer.from("ftypM4A "), 0, 0, 0, 0]))).toBe("mov");
    expect(audioContainer(Uint8Array.from(Buffer.from("OggS\0\0\0\0\0\0\0\0\0\0")))).toBe("ogg");
    expect(audioContainer(Uint8Array.from(Buffer.from("#EXTM3U\nfile:///data/based.sqlite\n")))).toBeUndefined();
    expect(audioContainer(Uint8Array.from(Buffer.from("ffconcat version 1.0\nfile /etc/passwd\n")))).toBeUndefined();
    expect(audioContainer(bytes(1, 2))).toBeUndefined();
  });
});

describe.skipIf(!ffmpeg)("voice notes get their text on the server", () => {
  it("transcribes a webm from the phone and an m4a from the watch without any app or idea rule", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-voice-server-"));
    const { bin, model } = fakeWhisper(dir);
    const webm = tone(dir, "phone.webm", 2, ["-c:a", "libopus"]);
    const m4a = tone(dir, "watch.m4a", 3, ["-c:a", "aac"]);
    const app = await startApp({ db: join(dir, "workspace.sqlite"), whisper: { bin, model, ffmpeg: ffmpeg! }, scheduleEvery: 3600000, voiceGraceMs: 0 });
    try {
      expect((await get(app.url + "/local/transcribe")).body).toMatchObject({ ready: true, decoder: true });
      const store = app.sync.store;
      const phone = saveQuickCapture(store, { id: "phone", source: "inbox", at: Date.now(), duration: 2,
        asset: { id: webm.hash, name: "Voice note · 10:15:00.webm", size: webm.data.length, mime: "audio/webm" } });
      const watch = saveQuickCapture(store, { id: "watch", source: "watch", at: Date.now(), duration: 3,
        asset: { id: m4a.hash, name: "Watch recording.m4a", size: m4a.data.length, mime: "audio/mp4" } });
      // Fester Ort: beide liegen in „Voice notes“, die neueste oben.
      expect(store.children("b:" + VOICE_NOTES_PAGE_ID)).toEqual([watch, phone]);
      expect(plainText(store.blocks.get(watch)?.text)).toMatch(/^Voice note — /);
      // Die Dateien kommen nach den Records an, wie beim Sync vom Gerät.
      for (const file of [webm, m4a]) {
        expect((await fetch(app.url + "/sync/v2/asset/" + file.hash, { method: "PUT", headers: auth, body: file.data })).status).toBe(200);
      }
      for (const page of [phone, watch]) {
        const [meeting] = store.children("b:" + page);
        await vi.waitFor(() => expect(meetingTranscript(store, meeting!).map(s => s.t).join(" ")).toBe("Hofladen am Samstag öffnen."), { timeout: 10000 });
        expect(plainText(store.blocks.get(page)?.text)).toBe("Hofladen am Samstag öffnen");
        expect(meetingInfo(store, meeting!)).toMatchObject({ status: "done", engine: "whisper.cpp" });
      }
      // Je Aufnahme ein Lauf, mit der dekodierten Länge (2 s und 3 s bei 32 000 Bytes je Sekunde, Opus rundet auf).
      const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n").map(Number).sort((a, b) => a - b);
      expect(calls).toHaveLength(2);
      expect(calls[0]).toBeGreaterThan(60000);
      expect(calls[0]).toBeLessThan(72000);
      expect(calls[1]).toBeGreaterThan(92000);
    } finally { await app.close(); }
  }, 30000);

  it("says so in the transcript when a recording is longer than the server decodes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-voice-long-"));
    const { bin, model } = fakeWhisper(dir);
    tone(dir, "short.webm", 2, ["-c:a", "libopus"]);
    const router = { add() {} } as unknown as Parameters<typeof registerTranscribeRoutes>[0];
    const texts = async (maxSeconds?: number) => {
      const ready = registerTranscribeRoutes(router, { bin, model, ffmpeg: ffmpeg!, ...(maxSeconds === undefined ? {} : { maxSeconds }) }, silentLogger);
      return (await (await ready())!({ path: join(dir, "short.webm") })).map((l) => l.text);
    };
    expect(await texts()).toEqual(["Hofladen am Samstag öffnen."]);
    expect(await texts(0)).toEqual([expect.stringContaining("The rest was not transcribed")]);
  }, 30000);

  it("gives a guest no transcript of a file they only know the hash of", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-voice-guest-"));
    const { bin, model } = fakeWhisper(dir);
    const own = tone(dir, "own.webm", 2, ["-c:a", "libopus"]);
    const foreign = tone(dir, "foreign.webm", 3, ["-c:a", "libopus"]);
    const app = await startApp({ db: join(dir, "workspace.sqlite"), whisper: { bin, model, ffmpeg: ffmpeg! }, scheduleEvery: 3600000, voiceGraceMs: 0 });
    try {
      const store = app.sync.store;
      const put = (file: typeof own, headers: Record<string, string>) => fetch(app.url + "/sync/v2/asset/" + file.hash, { method: "PUT", headers, body: file.data });
      await put(foreign, auth);
      const shared = app.pages.create({ title: "Shared", markdown: "Hi" });
      const link = (await post(app.url + "/share/v1/links", { pageID: shared, kind: "access", role: "edit" }, auth)).body as { secret: string };
      const guest = { Authorization: `Bearer ${link.secret}` };
      const sample = saveQuickCapture(store, { id: "sample", source: "inbox", at: Date.now(), duration: 2, asset: { id: "HASH", name: "Voice note.webm", size: 1, mime: "audio/webm" } });
      const block = JSON.stringify(store.blocks.get(store.children("b:" + sample)[0]!));
      const note = (id: string, hash: string) => ({ kind: "block", data: { ...JSON.parse(block.replaceAll("HASH", hash)), id, parent: "b:" + shared, stamp: { millis: Date.now(), counter: 0, node: "guest" } } });
      expect((await post(app.url + "/sync/v2/push", { records: [note("theirs", own.hash), note("spied", foreign.hash)], deletions: [] }, guest)).status).toBe(200);
      expect((await put(own, guest)).status).toBe(200);
      await vi.waitFor(() => expect(meetingTranscript(store, "theirs")).toHaveLength(1), { timeout: 10000 });
      expect(meetingTranscript(store, "spied")).toEqual([]);
      // Schickt der Gast die Datei selbst, bekommt er auch ihren Text.
      expect((await put(foreign, guest)).status).toBe(200);
      await vi.waitFor(() => expect(meetingTranscript(store, "spied")).toHaveLength(1), { timeout: 10000 });
    } finally { await app.close(); }
  });

  it("decodes a long recording in pieces of five minutes and counts the times from its start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-voice-long-"));
    const { bin, model } = fakeWhisper(dir);
    const long = tone(dir, "long.webm", 320, ["-c:a", "libopus", "-b:a", "12k"]);
    const app = await startApp({ db: join(dir, "workspace.sqlite"), whisper: { bin, model, ffmpeg: ffmpeg! }, scheduleEvery: 3600000, voiceGraceMs: 0 });
    try {
      const store = app.sync.store;
      const page = saveQuickCapture(store, { id: "long", source: "inbox", at: Date.now(), duration: 320,
        asset: { id: long.hash, name: "Voice note · 10:15:00.webm", size: long.data.length, mime: "audio/webm" } });
      await fetch(app.url + "/sync/v2/asset/" + long.hash, { method: "PUT", headers: auth, body: long.data });
      const [meeting] = store.children("b:" + page);
      await vi.waitFor(() => expect(meetingTranscript(store, meeting!)).toHaveLength(2), { timeout: 20000 });
      expect(meetingTranscript(store, meeting!).map(s => s.s)).toEqual([0, 300]);
      const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n").map(Number);
      expect(calls[0]).toBeGreaterThan(299 * 32000);
      expect(calls[0]).toBeLessThanOrEqual(44 + 300 * 32000);
      expect(calls[1]).toBeGreaterThan(19 * 32000);
      expect(calls[1]).toBeLessThan(22 * 32000);
    } finally { await app.close(); }
  }, 40000);

  it("after a restart names old watch notes and never replaces a transcript that is already there", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-voice-old-"));
    const { bin, model } = fakeWhisper(dir);
    const db = join(dir, "workspace.sqlite");
    const m4a = tone(dir, "old.m4a", 2, ["-c:a", "aac"]);
    const other = tone(dir, "other.m4a", 2, ["-c:a", "aac", "-b:a", "48k"]);
    // Erst ein Server ohne Spracherkennung: so sahen die alten Notizen aus.
    let app = await startApp({ db, scheduleEvery: 3600000 });
    const note = (id: string, file: typeof m4a) => saveQuickCapture(app.sync.store, { id, source: "watch", at: Date.now(), duration: 2,
      asset: { id: file.hash, name: "Watch recording.m4a", size: file.data.length, mime: "audio/mp4" } });
    const silent = note("silent", m4a), typed = note("typed", other);
    for (const file of [m4a, other]) await fetch(app.url + "/sync/v2/asset/" + file.hash, { method: "PUT", headers: auth, body: file.data });
    const [typedMeeting] = app.sync.store.children("b:" + typed);
    // Eine davon wurde von Hand transkribiert, hieß aber weiter nach der Datei (Titel wurde früher nicht nachgezogen).
    app.sync.store.transact("Old title", tx => {
      for (const id of [typed, typedMeeting!]) tx.update(id, b => { b.text = "Watch recording.m4a"; });
    });
    replaceTranscript(app.sync.store, typedMeeting!, [{ id: "s1", s: 0, e: 1, t: "Zaun streichen" }]);
    app.sync.store.transact("Old title", tx => {
      for (const id of [typed, typedMeeting!]) tx.update(id, b => { b.text = "Watch recording.m4a"; });
    });
    await app.close();
    app = await startApp({ db, whisper: { bin, model, ffmpeg: ffmpeg! }, scheduleEvery: 3600000, voiceGraceMs: 0 });
    try {
      const store = app.sync.store;
      await vi.waitFor(() => expect(plainText(store.blocks.get(silent)?.text)).toBe("Hofladen am Samstag öffnen"), { timeout: 10000 });
      expect(plainText(store.blocks.get(typed)?.text)).toBe("Zaun streichen");
      expect(meetingTranscript(store, typedMeeting!).map(s => s.t)).toEqual(["Zaun streichen"]);
      expect(readFileSync(join(dir, "calls"), "utf8").trim().split("\n")).toHaveLength(1);
    } finally { await app.close(); }
  }, 30000);

  it("gives up on a file it cannot decode instead of trying forever", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-voice-bad-"));
    const { bin, model } = fakeWhisper(dir);
    const db = join(dir, "workspace.sqlite");
    const bad = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(400, 7)]);
    const hash = createHash("sha256").update(bad).digest("hex");
    const app = await startApp({ db, whisper: { bin, model, ffmpeg: ffmpeg! }, scheduleEvery: 3600000, voiceGraceMs: 0 });
    try {
      const page = saveQuickCapture(app.sync.store, { id: "bad", source: "inbox", at: Date.now(), duration: 2,
        asset: { id: hash, name: "Voice note · 10:15:00.webm", size: bad.length, mime: "audio/webm" } });
      await fetch(app.url + "/sync/v2/asset/" + hash, { method: "PUT", headers: auth, body: bad });
      await vi.waitFor(() => expect(app.sync.db.all("SELECT state FROM server_voice_transcripts")[0]?.state).toBe("failed"), { timeout: 10000 });
      // Die Aufnahme bleibt, wie sie war: abspielbar, ohne Text, mit ihrem vorläufigen Namen.
      const [meeting] = app.sync.store.children("b:" + page);
      expect(meetingTranscript(app.sync.store, meeting!)).toHaveLength(0);
      expect(plainText(app.sync.store.blocks.get(page)?.text)).toMatch(/^Voice note — /);
    } finally { await app.close(); }
  }, 30000);
});
