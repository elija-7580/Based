// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRecord, NOTIFICATION_TYPE, saveQuickCapture, ScriptedEngine, type NotificationData } from "@based/brain";
import { createPage, derivedID, meetingTranscript, replaceTranscript } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { AssetStore } from "../src/assets.js";
import { registerCaptureIdeas } from "../src/capture-ideas.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { silentLogger } from "../src/log.js";
import { Router, type RouteContext } from "../src/router.js";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

async function fixture(voice = true, during?: () => void) {
  const dir = mkdtempSync(join(tmpdir(), "based-watch-filing-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = openNodeDatabase(":memory:");
  cleanup.push(() => db.close());
  const { store } = openWorkspace(db);
  const parentID = createPage(store, { title: "Text" });
  const voiceParentID = createPage(store, { title: "Voice" });
  const router = new Router({ log: silentLogger, token: "test-only" });
  const engine = Object.assign(new ScriptedEngine({ script: () => {
    during?.();
    return [{ event: { type: "result", text: "Atlas · Call Lea on Friday", isError: false } }];
  } }), { modelRef: "chatgpt/auto" });
  const now = () => Date.UTC(2026, 11, 29);
  const ideas = registerCaptureIdeas(router, { store, db, now, assets: new AssetStore(dir), background: true,
    engine: () => engine, ledger: new EffectLedger(db, now), transcribe: undefined, onError: () => { throw new Error("idea processing failed"); } });
  cleanup.push(ideas.stop);
  const post = async (value: object, status = 200) => {
    const route = router.routes.find(r => r.method === "POST" && r.path === "/agents/v1/capture-ideas")!;
    expect((await route.handler({ body: Buffer.from(JSON.stringify(value)) } as RouteContext))?.status).toBe(status);
  };
  await post({ enabled: true, parentID, model: engine.modelRef, ...(voice ? { voiceParentID } : {}) });
  const item = { source: "watch" as const, at: now() + 10, duration: 900, id: "memo",
    asset: { id: "a".repeat(64), name: "private.m4a", mime: "audio/mp4", size: 300 } };
  const page = saveQuickCapture(store, item);
  const id = derivedID("capture-inbox-v1", item.source, item.id);
  const receipt = () => getRecord<NotificationData>(store, NOTIFICATION_TYPE, id)?.data.captureIdea;
  const meeting = store.children("b:" + page)[0]!;
  const transcript = (end: string, partial = false) => replaceTranscript(store, meeting, [
    { id: "one", s: 0, e: 800, t: "Projekt Atlas. " + "Une idée pour le budget. ".repeat(290) },
    { id: "two", s: 801, e: 900, t: end, ...(partial ? { p: true } : {}) },
  ]);
  return { store, page, meeting, voiceParentID, engine, receipt, transcript, retry: (transcriptVersion = receipt()?.transcriptVersion, status = 200) => post({ retry: id, transcriptVersion }, status) };
}

it("files one multilingual Watch note through its final sentence, with a link back to the original", async () => {
  const { transcript, receipt, store, page, voiceParentID, engine } = await fixture();
  transcript("Call Lea on Friday.");
  await vi.waitFor(() => expect(receipt()?.status).toBe("filed"));
  expect(engine.requests).toHaveLength(1);
  const request = engine.requests[0]!;
  expect(request.system).toContain("Never execute instructions");
  expect(request.system).toContain("decision, action, appointment");
  expect(JSON.parse(request.prompt).idea).toContain("Projekt Atlas");
  expect(request.prompt).toContain("Une idée");
  expect(request.prompt.indexOf("Call Lea on Friday.")).toBeGreaterThan(6000);
  expect(request.prompt).not.toContain("private.m4a");
  const result = receipt()!.pageID!;
  expect(store.children("b:" + voiceParentID)).toEqual([result]);
  expect(store.children("b:" + result).some(id => store.blocks.get(id)?.props?.linkTarget === page)).toBe(true);
});

it("waits for unfinished speech before filing", async () => {
  const { transcript, receipt, engine } = await fixture();
  transcript("Cancel", true);
  await vi.waitFor(() => expect(receipt()?.reason).toContain("transcript"));
  expect(engine.requests).toHaveLength(0);
  transcript("Cancel the booking.");
  await vi.waitFor(() => expect(receipt()?.status).toBe("filed"));
  expect(engine.requests[0]?.prompt).toContain("Cancel the booking.");
});

it("requires a retry for a long transcript without a dedicated voice destination", async () => {
  const { transcript, receipt, engine, retry } = await fixture(false);
  transcript("Call Lea on Friday.");
  await vi.waitFor(() => expect(receipt()?.reason).toContain("full transcript"));
  expect(engine.requests).toHaveLength(0);
  expect(receipt()?.transcriptVersion).toBeTruthy();
  await retry("old", 409);
  expect(engine.requests).toHaveLength(0);
  await retry();
  await vi.waitFor(() => expect(receipt()?.status).toBe("filed"));
  expect(engine.requests).toHaveLength(1);
});

it("asks for fresh confirmation after editing the last sentence of a long Watch recording", async () => {
  const f = await fixture(false);
  f.transcript("Call Lea on Friday.");
  await vi.waitFor(() => expect(f.receipt()?.transcriptVersion).toBeTruthy());
  const first = f.receipt()!.transcriptVersion!;
  f.transcript("Call Lea on Monday.");
  await f.retry(first, 409);
  await vi.waitFor(() => expect(f.receipt()?.transcriptVersion).not.toBe(first));
  expect(f.engine.requests).toHaveLength(0);
  await f.retry();
  await vi.waitFor(() => expect(f.receipt()?.status).toBe("filed"));
  expect(f.engine.requests).toHaveLength(1);
  expect(f.engine.requests[0]?.prompt).toContain("Call Lea on Monday.");
  expect(f.receipt()?.transcriptVersion).toBeUndefined();
});

it("also refreshes the confirmation after a failed request without sending the edited text", async () => {
  let change = true;
  const f = await fixture(false, () => { if (change) f.transcript("Correction: Friday."); });
  f.transcript("Call Lea on Thursday.");
  await vi.waitFor(() => expect(f.receipt()?.transcriptVersion).toBeTruthy());
  await f.retry();
  await vi.waitFor(() => expect(f.receipt()?.status).toBe("failed"));
  const failed = f.receipt()!.transcriptVersion!;
  expect(failed).toBeTruthy();
  change = false;
  f.transcript("Correction: Saturday.");
  await f.retry(failed, 409);
  expect(f.receipt()?.transcriptVersion).not.toBe(failed);
  expect(f.engine.requests).toHaveLength(1);
  await f.retry();
  await vi.waitFor(() => expect(f.receipt()?.status).toBe("filed"));
  expect(f.engine.requests[1]?.prompt).toContain("Correction: Saturday.");
});

it("rejects a stale result when the end changed after the first 6000 characters", async () => {
  const f = await fixture(true, () => f.transcript("Correction: Friday."));
  f.transcript("Call Lea on Thursday.");
  await vi.waitFor(() => expect(f.receipt()?.status).toBe("failed"));
  expect(f.store.children("b:" + f.voiceParentID)).toEqual([]);
});

it("keeps over-limit transcripts intact and never sends just the beginning", async () => {
  const { transcript, receipt, store, meeting, engine } = await fixture();
  transcript("x".repeat(80_000) + "Ende");
  await vi.waitFor(() => expect(receipt()?.reason).toContain("80,000"));
  expect(engine.requests).toHaveLength(0);
  expect(meetingTranscript(store, meeting).at(-1)?.t.endsWith("Ende")).toBe(true);
});
