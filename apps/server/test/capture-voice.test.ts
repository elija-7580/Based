// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createPage, derivedID, meetingTranscript, transcriptChunks, type WorkspaceStore } from "@based/core";
import { getRecord, localModels, NOTIFICATION_TYPE, saveQuickCapture, ScriptedEngine, type NotificationData } from "@based/brain";
import { auth, get, post, startApp } from "./helpers.js";

it("receives the WAV after a restart and keeps one recording, transcript, result and backlink", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-voice-"));
  const db = join(dir, "workspace.sqlite");
  const real = process.env.BASED_TEST_WHISPER_DIR;
  const wav = real ? readFileSync(join(real, "whisper-src/samples/jfk.wav")) : Buffer.from(localModels.encodeWav(new Float32Array(32000)));
  const bin = real ? join(real, "whisper-build/bin/whisper-cli") : join(dir, "whisper-cli");
  const model = real ? join(real, "ggml-base.bin") : join(dir, "model");
  if (!real) {
    writeFileSync(model, "fixture");
    writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const arg = flag => process.argv[process.argv.indexOf(flag) + 1];
if (fs.readFileSync(arg("-f")).length !== 64044) process.exit(1);
fs.appendFileSync(${JSON.stringify(join(dir, "calls"))}, "1");
fs.writeFileSync(arg("-of") + ".json", JSON.stringify({ transcription: [
  { text: "Fünf Menschen zur Idee befragen", offsets: { from: 0, to: 2000 } }
] }));`, { mode: 0o700 });
  }
  const expected = real ? /country/i : /Fünf Menschen/;
  const hash = createHash("sha256").update(wav).digest("hex");
  const engine = Object.assign(new ScriptedEngine({ script: [{ text: "Konkrete Ausarbeitung" },
    { event: { type: "result", text: "Konkrete Ausarbeitung", isError: false } }] }), { modelRef: "chatgpt/auto" });
  const open = () => startApp({ db, agentEngine: () => () => engine, whisper: { bin, model, threads: 2 }, scheduleEvery: 3600000 });
  let app = await open();
  const route = "/agents/v1/capture-ideas";
  const item = (id: string) => ({ source: "inbox" as const, at: Date.now() + 10, id, duration: (wav.length - 44) / 32000,
    asset: { id: hash, name: "Idee.wav", size: wav.length, mime: "audio/wav" } });
  const receipt = (id: string) => getRecord<NotificationData>(app.sync.store, NOTIFICATION_TYPE, derivedID("capture-inbox-v1", "inbox", id))?.data.captureIdea;
  const put = () => fetch(app.url + "/sync/v2/asset/" + hash, { method: "PUT", headers: auth, body: wav });
  try {
    const parentID = createPage(app.sync.store, { title: "Text" });
    const voiceParentID = createPage(app.sync.store, { title: "Sprache" });
    const rule = { enabled: true, model: "chatgpt/auto", parentID };
    expect((await post(app.url + route, rule)).status).toBe(200);
    saveQuickCapture(app.sync.store, item("before"));
    await vi.waitFor(() => expect(receipt("before")?.reason).toContain("transcript"));
    expect((await post(app.url + route, { ...rule, voiceParentID })).status).toBe(200);
    const input = item("one");
    const page = saveQuickCapture(app.sync.store, input);
    await vi.waitFor(() => expect(receipt("one")).toMatchObject({ stage: "synced", reason: expect.stringContaining("audio file") }));
    await app.close();
    app = await open();
    expect((await get(app.url + route)).body).toMatchObject({ parentID, voiceParentID });
    const store = app.sync.store;
    expect(saveQuickCapture(store, input)).toBe(page);
    expect((await put()).status).toBe(200);
    expect((await put()).status).toBe(200);
    await vi.waitFor(() => expect(receipt("one")).toMatchObject({ stage: "transcribed", status: "filed" }), { timeout: real ? 30000 : 3000 });
    const [meeting] = store.children("b:" + page);
    expect(store.children("b:" + page)).toHaveLength(1);
    expect(meetingTranscript(store, meeting!).map(s => s.t).join(" ")).toMatch(expected);
    const result = receipt("one")!.pageID!;
    expect(store.children("b:" + voiceParentID)).toEqual([result]);
    expect(store.children("b:" + parentID)).toHaveLength(0);
    expect(store.children("b:" + result).some(id => store.blocks.get(id)?.props?.linkTarget === page)).toBe(true);
    expect(engine.requests).toHaveLength(1);
    expect(engine.requests[0]?.prompt).toMatch(expected);
    if (!real) expect(readFileSync(join(dir, "calls"), "utf8")).toBe("1");
  } finally { await app.close(); }
}, 40000);

it("files a voice idea when the app sends the same transcript meanwhile, and keeps the text once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-voice-twice-"));
  const wav = Buffer.from(localModels.encodeWav(new Float32Array(32000))), hash = createHash("sha256").update(wav).digest("hex");
  const bin = join(dir, "whisper-cli"), model = join(dir, "model");
  writeFileSync(model, "fixture");
  writeFileSync(bin, `#!/usr/bin/env node
const arg = flag => process.argv[process.argv.indexOf(flag) + 1];
require("node:fs").writeFileSync(arg("-of") + ".json", JSON.stringify({ transcription: [{ text: "Fünf Menschen befragen", offsets: { from: 0, to: 2000 } }] }));`, { mode: 0o700 });
  let late = (): void => undefined;
  const engine = Object.assign(new ScriptedEngine({ script: () => {
    late();
    return [{ text: "Ausarbeitung" }, { event: { type: "result", text: "Ausarbeitung", isError: false } }];
  } }), { modelRef: "chatgpt/auto" });
  const app = await startApp({ db: join(dir, "workspace.sqlite"), agentEngine: () => () => engine, whisper: { bin, model, threads: 2 }, scheduleEvery: 3600000 });
  try {
    const store: WorkspaceStore = app.sync.store, parentID = createPage(store, { title: "Ideen" });
    expect((await post(app.url + "/agents/v1/capture-ideas", { enabled: true, model: "chatgpt/auto", parentID, voiceParentID: parentID })).status).toBe(200);
    const page = saveQuickCapture(store, { source: "inbox", at: Date.now() + 10, id: "twice", duration: 2, asset: { id: hash, name: "Idee.wav", size: wav.length, mime: "audio/wav" } });
    const meeting = store.children("b:" + page)[0]!;
    // Das Gerät hat dieselbe Aufnahme selbst umgewandelt, sein Text kommt an, während das Modell schreibt.
    late = () => store.transact("Vom Gerät", (tx) => {
      const own = structuredClone(transcriptChunks(store, meeting)[0]!);
      tx.put({ kind: "block", data: { ...own, id: crypto.randomUUID(), props: { segments: own.props!.segments!.map((x) => ({ ...x, id: crypto.randomUUID() })) } } });
    });
    expect((await fetch(app.url + "/sync/v2/asset/" + hash, { method: "PUT", headers: auth, body: wav })).status).toBe(200);
    const receipt = () => getRecord<NotificationData>(store, NOTIFICATION_TYPE, derivedID("capture-inbox-v1", "inbox", "twice"))?.data.captureIdea;
    await vi.waitFor(() => expect(receipt()).toMatchObject({ stage: "transcribed", status: "filed" }), { timeout: 5000 });
    await vi.waitFor(() => expect(meetingTranscript(store, meeting).map((x) => x.t)).toEqual(["Fünf Menschen befragen"]));
    expect(engine.requests).toHaveLength(1);
  } finally { await app.close(); }
}, 20000);
