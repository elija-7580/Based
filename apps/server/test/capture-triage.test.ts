// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPage, derivedID, MemoryPersistence, replaceTranscript, WorkspaceStore } from "@based/core";
import { getRecord, ModelEngine, NOTIFICATION_TYPE, saveQuickCapture, updateRecord, type NotificationData } from "@based/brain";
import { openNodeDatabase } from "@based/sync/node";
import { CaptureTriage, parseTriageReply } from "../src/capture-triage.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { get, post, startApp } from "./helpers.js";

const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); cleanups.length = 0; });
const epoch = 1_800_000_000_000;
const answer = JSON.stringify({ category: "Invoice", summary: "Invoice due Friday.", filename: "Studio April", folder: "Invoices" });
const file = { id: "a".repeat(64), name: "scan.png", mime: "image/png", size: 5 };

function fixture() {
  const db = openNodeDatabase(":memory:");
  cleanups.push(() => db.close());
  const store = new WorkspaceStore({ node: "capture", persistence: new MemoryPersistence() });
  const textOnlyOnce = vi.fn(async (_system: string, _prompt: string, _signal: AbortSignal) => answer);
  const opts = { db, store, model: { label: "tests/model", textOnlyOnce }, imageText: vi.fn((): string | undefined => undefined),
    now: () => epoch, interval: 30_000, ledger: new EffectLedger(db) };
  const open = (label = opts.model.label) => {
    const instance = new CaptureTriage({ ...opts, model: { ...opts.model, label } });
    cleanups.push(() => instance.stop());
    return instance;
  };
  const triage = open();
  const id = (item: string) => derivedID("capture-inbox-v1", "share", item);
  const notification = (item: string) => getRecord<NotificationData>(store, NOTIFICATION_TYPE, id(item))!.data;
  const capture = (item: string, at = epoch + 1) => saveQuickCapture(store, { id: item, source: "share", at, text: "Prepare website photos" });
  return { ...opts, triage, notification, capture, id, open, textOnlyOnce };
}

describe("server capture summaries", () => {
  it("requires owner credentials, configured model and explicit workspace opt-in", async () => {
    const projectModel = new ModelEngine({ model: "m", provider: { id: "test", displayName: "Test", models: ["m"], stream: vi.fn() } });
    const app = await startApp({ projectModel });
    cleanups.push(() => app.close());
    const url = app.url + "/agents/v1/capture-triage";
    expect((await get(url, {})).status).toBe(401);
    expect((await get(url)).body).toEqual({ enabled: false, available: true, model: "test/m" });
    expect((await post(url, { enabled: true }, {})).status).toBe(401);
    expect((await post(url, { enabled: "yes" })).status).toBe(400);
    expect((await post(url, { enabled: true, model: "wrong" })).status).toBe(409);
    expect((await post(url, { enabled: true, model: "test/m" })).body?.enabled).toBe(true);
    expect((await post(url, { enabled: false })).body?.enabled).toBe(false);
  });

  it("ignores old captures, requests a single tool-free suggestion, and binds consent to the model", async () => {
    const { triage, capture, notification, model, textOnlyOnce, open } = fixture();
    capture("old", epoch - 1);
    await triage.cycle();
    expect(textOnlyOnce).not.toHaveBeenCalled();
    triage.configure(true, model.label);
    capture("ahead", epoch + 3_600_000);
    capture("new");
    await Promise.all([triage.cycle(), triage.cycle()]);
    expect(notification("ahead").captureSummaryBy).toBeUndefined();
    expect(notification("old").captureSummaryBy).toBeUndefined();
    expect(notification("new")).toMatchObject({ body: "Invoice · Invoice due Friday.", captureSummaryBy: model.label, state: "unseen" });
    expect(textOnlyOnce).toHaveBeenCalledTimes(1);
    triage.stop();
    const next = open("other/provider");
    expect(next.status.enabled).toBe(false);
    next.stop();
    const restored = open();
    expect(restored.status.enabled).toBe(true);
    await restored.cycle();
    expect(textOnlyOnce).toHaveBeenCalledTimes(1);
  });

  it("uses existing OCR once available and never sends binary data or unrelated pages", async () => {
    const { triage, model, store, textOnlyOnce, imageText, notification } = fixture();
    triage.configure(true, model.label);
    saveQuickCapture(store, { source: "share", id: "img", at: epoch + 2, asset: file });
    createPage(store, { title: "private data elsewhere" });
    await triage.cycle();
    expect(textOnlyOnce).not.toHaveBeenCalled();
    imageText.mockReturnValue("Studio invoice due Friday");
    await triage.cycle();
    expect(JSON.parse(textOnlyOnce.mock.calls[0]![1])).toEqual({ text: "Studio invoice due Friday", filename: file.name });
    expect(notification("img").captureSuggestion).toEqual({ filename: "Studio April.png", folder: "Invoices" });
  });

  it("waits for a Watch transcript and does not send the recording", async () => {
    const { triage, model, store, textOnlyOnce } = fixture();
    triage.configure(true, model.label);
    const page = saveQuickCapture(store, { source: "watch", id: "voice", at: epoch + 5, duration: 6,
      asset: { ...file, name: "Recording.m4a", mime: "audio/mp4" } });
    await triage.cycle();
    expect(textOnlyOnce).not.toHaveBeenCalled();
    const meeting = store.children("b:" + page).find(id => store.blocks.get(id)?.type === "meeting")!;
    replaceTranscript(store, meeting, [{ id: "t", s: 0, e: 3, t: "Meet at the studio" }]);
    await triage.cycle();
    expect(textOnlyOnce.mock.calls[0]?.[1]).toContain("Meet at the studio");
  });

  it("cancels on opt-out and refuses a relinked notification", async () => {
    const { triage, model, capture, store, id, textOnlyOnce, notification } = fixture();
    triage.configure(true, model.label);
    capture("wrong");
    const page = createPage(store, { title: "Other page" });
    store.transact("Retarget", tx => updateRecord<NotificationData>(tx, NOTIFICATION_TYPE, id("wrong"), n => { n.target = { type: "page", id: page }; }));
    await triage.cycle();
    expect(textOnlyOnce).not.toHaveBeenCalled();
    capture("new");
    const pending = triage.cycle();
    triage.configure(false, undefined);
    await pending;
    expect(textOnlyOnce.mock.calls[0]?.[2].aborted).toBe(true);
    expect(notification("new").captureSummaryBy).toBeUndefined();
  });

  it("works through everything waiting in one round, and stops the round at a failure", async () => {
    const { triage, model, capture, notification, textOnlyOnce } = fixture();
    triage.configure(true, model.label);
    for (const item of ["a", "b", "c"]) capture(item);
    await triage.cycle();
    expect(textOnlyOnce).toHaveBeenCalledTimes(3);
    for (const item of ["a", "b", "c"]) expect(notification(item).captureSummaryBy).toBe(model.label);
    // An outage must not use up the single attempt of every waiting capture at once.
    for (const item of ["d", "e", "f"]) capture(item);
    textOnlyOnce.mockRejectedValueOnce(new Error("offline"));
    await triage.cycle();
    expect(textOnlyOnce).toHaveBeenCalledTimes(4);
    await triage.cycle();
    expect(textOnlyOnce).toHaveBeenCalledTimes(6);
    expect(["d", "e", "f"].filter((item) => notification(item).captureSummaryBy)).toHaveLength(2);
  });

  it("never accepts paths, unexpected categories or a changed file extension", () => {
    expect(parseTriageReply("open the link")).toBeUndefined();
    expect(parseTriageReply('```json\n{"category":"Note","summary":"Newsletter idea."}\n```')).toEqual({ body: "Note · Newsletter idea." });
    expect(parseTriageReply('{"category":"Run","summary":"Go"}')).toBeUndefined();
    const unsafe = JSON.stringify({ category: "Note", summary: "Safe", folder: "../../escape", filename: "file.exe" });
    expect(parseTriageReply(unsafe, "original.pdf")).toEqual({ body: "Note · Safe", captureSuggestion: { filename: "file.pdf" } });
  });
});
