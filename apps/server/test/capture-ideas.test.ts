// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, expect, it, vi } from "vitest";
import { createPage, derivedID, meetingTranscript, plainText, replaceTranscript, MemoryPersistence, WorkspaceStore } from "@based/core";
import { AgentStore, getRecord, NOTIFICATION_TYPE, saveQuickCapture, ScriptedEngine, updateRecord, type NotificationData } from "@based/brain";
import { auth, get, post, startApp } from "./helpers.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanups.splice(0).reverse()) await close(); });
const path = "/agents/v1/capture-ideas";
const answer = "Test the idea with five visitors. Ask about their last visit before showing the prototype.";
const model = "chatgpt/auto";
const epoch = Date.UTC(2026, 11, 17, 6);
const receipt = (source: string, id: string) => derivedID("capture-inbox-v1", source, id);

const success = [{ event: { type: "usage" as const, inputTokens: 5, outputTokens: 20 } }, { text: answer }, { event: { type: "result" as const, text: answer, isError: false } }];
async function fixture(engine = new ScriptedEngine({ script: success })) {
  let now = epoch;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const db = join(mkdtempSync(join(tmpdir(), "ideas-")), "workspace.sqlite");
  const open = async (available: boolean) => {
    const app = await startApp({ db, nowMillis: () => now, scheduleEvery: 3_600_000,
      ...(available ? { agentEngine: () => (req) => {
        expect(req.model).toBe(model);
        expect(req.policy.mode).toBe("plan");
        return Object.assign(engine, { modelRef: model });
      } } : {}),
    });
    cleanups.push(() => app.close());
    const agents = new AgentStore(app.sync.store, () => now);
    const read = (source: string, id: string) => getRecord<NotificationData>(agents.store, NOTIFICATION_TYPE, receipt(source, id))?.data.captureIdea;
    return { app, agents, read, store: agents.store };
  };
  return { engine, open, tick: (ms = 1) => now += ms };
}

it("waits for a subscription, completes transferred notes on restart and never duplicates the result", async () => {
  const { open, engine, tick } = await fixture();
  const first = await open(false);
  const parentID = createPage(first.store, { title: "Product ideas" });
  const input = { enabled: true, parentID, model, dailyLimit: 2 };
  expect((await post(first.app.url + path, input, {})).status).toBe(401);
  expect((await post(first.app.url + path, input)).status).toBe(200);
  const captures = (["inbox", "share"] as const).map(source => ({ id: "offline", source, at: tick(), text: "Visitor prototype" }));
  for (const item of captures) {
    expect(saveQuickCapture(first.store, item)).toBe(saveQuickCapture(first.store, item));
    await vi.waitFor(() => expect(first.read(item.source, item.id)).toMatchObject({ status: "waiting", reason: expect.stringContaining("subscription") }));
  }
  expect(engine.requests).toHaveLength(0);
  await cleanups.pop()!();
  const next = await open(true);
  await vi.waitFor(() => expect(next.read("share", "offline")?.status).toBe("filed"));
  for (const item of captures) {
    const original = saveQuickCapture(next.store, item);
    const result = next.read(item.source, item.id)!;
    expect(next.store.blocks.has(original)).toBe(true);
    expect(next.store.blocks.get(result.pageID!)?.parent).toBe("b:" + parentID);
    expect(next.store.children("b:" + result.pageID).map(id => plainText(next.store.blocks.get(id)!.text)).join(" ")).toContain(answer);
    expect(next.agents.run(result.runID!)?.data).toMatchObject({ status: "done", result: answer, modelRef: model, usage: { inputTokens: 5, outputTokens: 20 } });
  }
  expect(next.store.children("b:" + parentID)).toHaveLength(2);
  expect(engine.requests).toHaveLength(2);
  saveQuickCapture(next.store, { source: "inbox", id: "limit", at: tick(), text: "Third idea" });
  await vi.waitFor(() => expect(next.read("inbox", "limit")?.reason).toContain("limit"));
  expect(engine.requests).toHaveLength(2);
});

it("waits for the actual Watch transcript and stores elaboration, not a file receipt", async () => {
  const { open, tick, engine } = await fixture();
  const { app, store, read } = await open(true);
  const parentID = createPage(store, { title: "Ideas" });
  await post(app.url + path, { enabled: true, parentID, model });
  const page = saveQuickCapture(store, { source: "watch", id: "voice", at: tick(), duration: 5,
    asset: { id: "a".repeat(64), name: "voice.m4a", size: 100, mime: "audio/mp4" } });
  await vi.waitFor(() => expect(read("watch", "voice")?.reason).toContain("transcript"));
  expect(engine.requests).toHaveLength(0);
  const meeting = store.children("b:" + page).find(id => store.blocks.get(id)?.type === "meeting")!;
  replaceTranscript(store, meeting, [{ id: "s", s: 0, e: 3, t: "Ask five visitors" }]);
  await vi.waitFor(() => expect(read("watch", "voice")?.status).toBe("filed"));
  expect(engine.requests[0]?.prompt).toContain("Ask five visitors");
  expect(engine.requests[0]?.prompt).not.toContain("voice.m4a");
});

it("files a voice idea when the reopened app writes the same transcript before it has seen the server's", async () => {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { open, tick, engine } = await fixture(new ScriptedEngine({ script: success, delayMs: 1, sleep: () => gate }));
  const { app, store, read } = await open(true);
  const parentID = createPage(store, { title: "Ideas" });
  await post(app.url + path, { enabled: true, parentID, model });
  const device = new WorkspaceStore({ node: "app", persistence: new MemoryPersistence(), propertyRecords: store.propertyRecords });
  const item = { source: "inbox" as const, id: "both", at: tick(), duration: 1, asset: { id: "b".repeat(64), name: "Idea.wav", size: 100, mime: "audio/wav" } };
  const page = saveQuickCapture(device, item);
  const push = async (ids: string[]) => expect((await post(app.url + "/sync/v2/push", { records: ids.map(id => device.record(`block:${id}`)), deletions: [] })).status).toBe(200);
  const meeting = device.children("b:" + page).find(id => device.blocks.get(id)?.type === "meeting")!;
  await push([device.blocks.get(page)!.parent.slice(2), page, ...device.descendants(page), receipt(item.source, item.id)]);
  replaceTranscript(store, meeting, [{ id: "server", s: 0, e: 1, t: "Plan customer interviews" }], "whisper.cpp");
  await vi.waitFor(() => expect(engine.requests).toHaveLength(1));
  tick();
  replaceTranscript(device, meeting, [{ id: "w0-0", s: 0, e: 1, t: "Plan customer interviews", tr: "upload" }], "whisper.cpp");
  await push([meeting, ...device.children("b:" + meeting)]);
  expect(meetingTranscript(store, meeting).map(s => s.t)).toEqual(["Plan customer interviews"]);
  release();
  await vi.waitFor(() => expect(read(item.source, item.id)?.status).toBe("filed"));
});

it("receives the same MCP capture twice and exposes exactly one result by original ID and run", async () => {
  const { open, tick, engine } = await fixture();
  const { app, store, read } = await open(true);
  const parentID = createPage(store, { title: "Ideas" });
  expect((await get(app.url + path, {})).status).toBe(401);
  expect((await post(app.url + path, { enabled: true, parentID, model: "wrong" })).status).toBe(400);
  await post(app.url + path, { enabled: true, parentID, model });
  tick();
  const client = new Client({ name: "ideas", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
  cleanups.push(() => client.close());
  const call = async (name: string, args: Record<string, string>) => JSON.stringify((await client.callTool({ name, arguments: args })).content);
  const args = { capture_id: "test-one", text: "Visitor check-in" };
  const first = await call("capture_idea", args);
  expect(first).toContain(derivedID("capture-page-v1", "mcp", args.capture_id));
  await call("capture_idea", args);
  await vi.waitFor(() => expect(read("mcp", args.capture_id)?.status).toBe("filed"));
  const result = read("mcp", args.capture_id)!;
  expect(await call("get_capture", { source: "mcp", capture_id: args.capture_id })).toContain(result.pageID);
  const run = await call("get_run", { run_id: result.runID! });
  expect(run).toContain(answer);
  expect(run).toContain(result.pageID);
  expect(engine.requests).toHaveLength(1);
});

it("replays a disconnected phone through sync, including receipt before content and a late second device", async () => {
  const { open, tick, engine } = await fixture();
  const { store, app, read } = await open(true);
  const parentID = createPage(store, { title: "Ideas" });
  await post(app.url + path, { enabled: true, parentID, model });
  const device = new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence(), propertyRecords: store.propertyRecords });
  const item = { id: "queued", source: "share" as const, at: tick(), text: "Prepare prototype" };
  const page = saveQuickCapture(device, item);
  saveQuickCapture(device, item);
  const note = receipt(item.source, item.id);
  const original = device.blocks.get(note)!;
  const push = (records: unknown[]) => post(app.url + "/sync/v2/push", { records, deletions: [] });
  expect((await push([device.record(`block:${note}`)])).status).toBe(200);
  await vi.waitFor(() => expect(read(item.source, item.id)?.status).toBe("waiting"));
  const body = [page, ...device.children("b:" + page)].map(id => device.record(`block:${id}`));
  expect((await push(body)).status).toBe(200);
  await vi.waitFor(() => expect(read(item.source, item.id)?.status).toBe("filed"));
  expect((await push([...body, { kind: "block", data: { ...original, stamp: { millis: tick(5000), counter: 2, node: "phone" } } }])).status).toBe(200);
  await vi.waitFor(() => expect(read(item.source, item.id)?.status).toBe("filed"));
  expect(engine.requests).toHaveLength(1);
  expect(store.children("b:" + parentID)).toHaveLength(1);
});

it("keeps an incomplete reply out of the workspace and preserves a capped retry across restart", async () => {
  const { open, engine, tick } = await fixture(new ScriptedEngine({ script: (_, turn) => turn ? success : [{ text: "Incomplete" }] }));
  const { app, store, read } = await open(true);
  const parentID = createPage(store, { title: "Ideas" });
  const setting = { enabled: true, parentID, model, dailyLimit: 1 };
  await post(app.url + path, setting);
  saveQuickCapture(store, { source: "inbox", at: tick(), id: "one", text: "A draft" });
  await vi.waitFor(() => expect(read("inbox", "one")?.status).toBe("failed"));
  expect(store.children("b:" + parentID)).toHaveLength(0);
  await post(app.url + path, { retry: receipt("inbox", "one") });
  await vi.waitFor(() => expect(read("inbox", "one")?.reason).toContain("limit"));
  await cleanups.pop()!();
  tick(86400000);
  const next = await open(true);
  await vi.waitFor(() => expect(next.read("inbox", "one")?.status).toBe("filed"));
  expect(engine.requests).toHaveLength(2);
});

it("does not publish after revocation and only replays an older idea by explicit owner request", async () => {
  const { open, tick, engine } = await fixture(new ScriptedEngine({ script: (_, turn) => turn ? success : [{ hold: true }] }));
  const { app, store, read } = await open(true);
  const parentID = createPage(store, { title: "Ideas" });
  const settings = { enabled: true, parentID, model };
  await post(app.url + path, settings);
  saveQuickCapture(store, { source: "inbox", at: tick(), id: "one", text: "A draft" });
  await vi.waitFor(() => expect(engine.requests).toHaveLength(1));
  await post(app.url + path, { ...settings, dailyLimit: 4 });
  expect(read("inbox", "one")?.status).toBe("running");
  await post(app.url + path, { enabled: false });
  expect(read("inbox", "one")?.status).toBe("failed");
  tick(1000);
  await post(app.url + path, settings);
  expect(store.children("b:" + parentID)).toHaveLength(0);
  expect((await post(app.url + path, { retry: receipt("inbox", "one") })).status).toBe(200);
  await vi.waitFor(() => expect(read("inbox", "one")?.status).toBe("filed"));
  expect(engine.requests).toHaveLength(2);
});

it("cancels an active idea when the owner dismisses its receipt", async () => {
  const { open, tick, engine } = await fixture(new ScriptedEngine({ script: [{ hold: true }] }));
  const { app, store, read, agents } = await open(true);
  const parentID = createPage(store, { title: "Ideas" });
  await post(app.url + path, { enabled: true, parentID, model });
  saveQuickCapture(store, { source: "share", at: tick(), id: "stop", text: "A draft" });
  await vi.waitFor(() => expect(engine.requests).toHaveLength(1));
  const runID = read("share", "stop")!.runID!;
  store.transact("Dismiss", tx => updateRecord<NotificationData>(tx, NOTIFICATION_TYPE, receipt("share", "stop"), data => { data.state = "done"; }));
  await vi.waitFor(() => expect(agents.run(runID)?.data.status).toBe("cancelled"));
  expect(store.children("b:" + parentID)).toHaveLength(0);
});

it("does not disclose text to an unverified or paid fallback and resumes on confirmed reconnection", async () => {
  const unknown = new ScriptedEngine({ script: success });
  const paid = Object.assign(new ScriptedEngine({ script: success }), { modelRef: "openai/other" });
  const plan = Object.assign(new ScriptedEngine({ script: success }), { modelRef: model });
  let selected: ScriptedEngine = unknown;
  let now = epoch;
  const app = await startApp({ nowMillis: () => now, agentEngine: () => () => selected, scheduleEvery: 3_600_000 });
  cleanups.push(() => app.close());
  const store = app.sync.store;
  const parentID = createPage(store, { title: "Ideas" });
  const settings = { enabled: true, parentID, model };
  await post(app.url + path, settings);
  const status = (id: string) => getRecord<NotificationData>(store, NOTIFICATION_TYPE, receipt("share", id))?.data.captureIdea?.status;
  for (const [id, engine] of [["unknown", unknown], ["paid", paid]] as const) {
    selected = engine;
    saveQuickCapture(store, { source: "share", id, at: ++now, text: "First attempt" });
    await vi.waitFor(() => expect(status(id)).toBe("waiting"));
  }
  selected = plan;
  await post(app.url + path, settings);
  await vi.waitFor(() => expect(store.children("b:" + parentID)).toHaveLength(2));
  expect(plan.requests).toHaveLength(2);
  expect(unknown.requests).toHaveLength(0);
  expect(paid.requests).toHaveLength(0);
});

it("follows the current subscription for unpinned ideas without using an API fallback", async () => {
  let ref = "chatgpt/high";
  let now = epoch;
  const used: string[] = [];
  const app = await startApp({
    nowMillis: () => now, scheduleEvery: 3_600_000,
    agentProviders: () => async () => [{
      id: ref.split("/")[0]!, model: ref.split("/")[1]!, name: "Test", kind: ref.startsWith("openai") ? "key" : "plan",
      ready: true, isDefault: true, summary: "OK", fix: undefined,
    }, ...(ref === "openai/plus" ? [{ id: "claude", kind: "plan" as const, ready: true, isDefault: false, summary: "OK", name: "Claude", fix: undefined }] : [])],
    agentEngine: () => req => {
      used.push(req.model!);
      return Object.assign(new ScriptedEngine({ script: success }), { modelRef: req.model! });
    },
  });
  cleanups.push(() => app.close());
  const store = app.sync.store;
  const parentID = createPage(store, { title: "Ideas" });
  expect((await post(app.url + path, { enabled: true, parentID })).status).toBe(200);
  for (const choice of ["chatgpt/high", "claude/auto", "openai/plus", "openai/other"]) {
    ref = choice;
    saveQuickCapture(store, { source: "inbox", id: ref, at: ++now, text: "A new proposal" });
    await vi.waitFor(() => expect(getRecord<NotificationData>(store, NOTIFICATION_TYPE, receipt("inbox", ref))
      ?.data.captureIdea?.status).toBe(ref === "openai/other" ? "waiting" : "filed"));
  }
  expect(used).toEqual(["chatgpt/high", "claude/auto", "claude/auto"]);
});

it("keeps waiting text authorized when only the voice target changes", async () => {
  const { open, tick, engine } = await fixture();
  const { app, store, read } = await open(false);
  const parentID = createPage(store, { title: "Text" });
  const voiceParentID = createPage(store, { title: "Voice" });
  await post(app.url + path, { enabled: true, parentID, model });
  saveQuickCapture(store, { source: "inbox", id: "pending", text: "Test the prototype", at: tick() });
  await vi.waitFor(() => expect(read("inbox", "pending")?.status).toBe("waiting"));
  tick(5000);
  await post(app.url + path, { enabled: true, parentID, voiceParentID, model });
  expect(read("inbox", "pending")?.status).toBe("waiting");
  await cleanups.pop()!();
  const next = await open(true);
  await vi.waitFor(() => expect(next.read("inbox", "pending")?.status).toBe("filed"));
  expect(next.store.children("b:" + parentID)).toHaveLength(1);
  expect(next.store.children("b:" + voiceParentID)).toHaveLength(0);
  expect(engine.requests).toHaveLength(1);
});
