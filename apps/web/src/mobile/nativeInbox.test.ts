// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { File as NodeFile } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listRecords, NOTIFICATION_TYPE, type NotificationData } from "@based/brain";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";
import { saveCapture } from "../inbox/capture.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import type { StoreClient } from "../worker/client.js";
import { startNativeInbox, type CapturePort, type NativeCapture } from "./nativeInbox.js";
import { subscribeNativePairing } from "./nativePairing.js";

const status = vi.hoisted(() => ({ persistent: true, state: "local", storageWarnings: [] as string[] }));
const changes = vi.hoisted(() => new Set<() => void>());
vi.mock("../editorSlot.js", () => ({ editorClient: () => ({
  getState: () => ({ status }),
  subscribe(fn: () => void) { changes.add(fn); return () => changes.delete(fn); },
}) }));
afterEach(() => { status.storageWarnings = []; status.persistent = true; status.state = "local"; vi.unstubAllGlobals(); });

it("replays an interrupted Watch delivery from disk and syncs one page and one receipt to the Mac", async () => {
  // SQLite returns bytes from Node's realm. Use that realm for file reads and BLOB decoding, too.
  vi.stubGlobal("Uint8Array", new TextEncoder().encode().constructor);
  vi.stubGlobal("File", NodeFile);
  const dir = mkdtempSync(join(tmpdir(), "based-watch-"));
  const server = new FakeServer();
  function device(node: string) {
    const db = openNodeDatabase(join(dir, node + ".sqlite"));
    const { store, persistence } = openWorkspace(db, { node, propertyRecords: server.store.propertyRecords });
    const host = new AgentHost(store, undefined, { autoSync: false });
    const client = { agents: async (action: AgentAction) => host.handle(action) } as unknown as StoreClient;
    const sync = new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch });
    return { store, client, sync, close: () => { host.dispose(); sync.stop(); db.close(); } };
  }
  const note = { source: "watch", id: "11111111-2222-4333-8444-555555555555", at: 1_800_000_000_000, name: "Watch note.txt", mime: "text/plain" };
  const sent: string[] = [];
  const port: CapturePort = { async postMessage(request) {
    sent.push(request.op);
    if (request.op === "pending") return [note, note];
    if (request.op === "read") return btoa("Bring the map");
    return true;
  } };
  let phone = device("iphone");
  const mac = device("mac");
  const pages: string[] = [];
  const save = async (entry: NativeCapture) => { pages.push(await saveCapture(phone.client, entry)); };
  let stop = startNativeInbox(async entry => { await save(entry); stop(); }, port);
  try {
    await vi.waitFor(() => expect(pages).toHaveLength(1));
    expect(sent).toEqual(["pending", "read"]);
    phone.close();
    phone = device("iphone");
    expect(phone.store.blocks.get(pages[0]!)?.text).toBe("Bring the map");
    stop = startNativeInbox(save, port);
    await vi.waitFor(() => expect(sent).toEqual(["pending", "read", "pending", "read", "done"]));
    expect(pages).toEqual([pages[0], pages[0]]);
    await phone.sync.syncOnce();
    await mac.sync.syncOnce();
    for (const { store } of [phone, server, mac]) {
      expect(store.children("w").filter(id => store.blocks.get(id)?.type === "page")).toEqual([pages[0]]);
      expect(store.children("b:" + pages[0]).map(id => store.blocks.get(id)?.text), store.clock.node).toEqual(["Bring the map"]);
      expect(listRecords<NotificationData>(store, NOTIFICATION_TYPE)).toMatchObject([{ data: { captureID: note.id, target: { id: pages[0] } } }]);
    }
  } finally {
    stop();
    phone.close();
    mac.close();
    server.persistence.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("retains a capture if storage becomes temporary during save and resumes once it is writable", async () => {
  const note = { source: "watch", id: "note", at: 10, name: "note.txt", mime: "text/plain" };
  const sent: string[] = [];
  const port: CapturePort = { async postMessage(request) {
    sent.push(request.op);
    return request.op === "pending" ? [note] : btoa("Hello");
  } };
  const save = vi.fn().mockImplementationOnce(async () => {
    status.persistent = false;
    changes.forEach(fn => fn());
  }).mockResolvedValue(undefined);
  const stop = startNativeInbox(save, port);
  try {
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    status.persistent = true;
    status.state = "readonly";
    changes.forEach(fn => fn());
    expect(sent).toEqual(["pending", "read"]);
    status.state = "offline";
    changes.forEach(fn => fn());
    await vi.waitFor(() => expect(sent).toEqual(["pending", "read", "pending", "read", "done"]));
  } finally { stop(); }
  expect(changes.size).toBe(0);
});

it("rechecks the asset store after reading audio and picks up the file when WebKit resumes", async () => {
  const entry = { source: "watch", id: "audio", at: 10, name: "Voice.m4a", mime: "audio/mp4" };
  const sent: string[] = [];
  const port: CapturePort = { async postMessage(request) {
    sent.push(request.op);
    if (request.op === "pending") return [entry];
    if (request.op === "read" && sent.length === 2) status.storageWarnings = ["Files are temporary (assets: quota)."];
    return btoa("audio");
  } };
  const save = vi.fn().mockResolvedValue(undefined);
  const stop = startNativeInbox(save, port);
  try {
    await vi.waitFor(() => expect(sent).toEqual(["pending", "read"]));
    expect(save).not.toHaveBeenCalled();
    status.storageWarnings = [];
    window.dispatchEvent(new Event("pageshow"));
    await vi.waitFor(() => expect(sent).toEqual(["pending", "read", "pending", "read", "done"]));
    expect(save).toHaveBeenCalledOnce();
  } finally { stop(); }
});

it("keeps the Watch original when files are in memory only, then retries on foreground", async () => {
  const entry = { source: "watch", id: "voice", at: 10, name: "Idea.m4a", mime: "audio/mp4" };
  const text = { ...entry, id: "note", name: "note.txt", mime: "text/plain" };
  const requests: string[] = [];
  const port: CapturePort = { async postMessage(req) {
    requests.push(req.op);
    return req.op === "pending" ? (requests.length === 1 ? [text, entry] : [entry]) : btoa("voice");
  } };
  const save = vi.fn().mockResolvedValue(undefined);
  status.storageWarnings = ["Files you add are kept in memory only (assets: quota)."];
  const stop = startNativeInbox(save, port);
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(requests).toEqual(["pending", "read", "done"]);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: "note" }));
    status.storageWarnings = [];
    window.dispatchEvent(new Event("based:capture-inbox"));
    await vi.waitFor(() => expect(requests).toEqual(["pending", "read", "done", "pending", "read", "done"]));
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ id: "voice" }));
  } finally { stop(); }
});

it("acknowledges committed captures only, retries failed saves and coalesces foreground events", async () => {
  const success: NativeCapture[] = [];
  const delivered = new Set<string>();
  const share = { source: "share", id: "photo", at: 30, mime: "image/png", name: "Screenshot.png" };
  const watch = { source: "watch", id: "audio", at: 20, mime: "audio/mp4", name: "Recording.m4a", duration: 5.5 };
  let fail = true;
  const port: CapturePort = { async postMessage(req) {
    if (req.op === "pending") return [share, watch, { ...watch, id: "../invalid" }].filter(x => !delivered.has(x.id));
    if (req.op === "read") return btoa("data");
    if (req.op === "done") delivered.add(req.id);
    return true;
  } };
  const stop = startNativeInbox(async capture => {
    if (capture.source === "watch" && fail) throw new Error("storage unavailable");
    success.push(capture);
  }, port);
  try {
    await vi.waitFor(() => expect([...delivered]).toEqual(["photo"]));
    expect(success[0]?.file).toMatchObject({ name: "Screenshot.png", type: "image/png", size: 4, lastModified: 30 });
    fail = false;
    for (let i = 0; i < 3; i++) window.dispatchEvent(new Event("based:capture-inbox"));
    await vi.waitFor(() => expect([...delivered]).toEqual(["photo", "audio"]));
    expect(success).toHaveLength(2);
    expect(success[1]).toMatchObject({ source: "watch", id: "audio", duration: 5.5, file: { type: "audio/mp4" } });
  } finally { stop(); }
});

it("surfaces a cold-start one-time link once, without changing browser history", async () => {
  const input = "based://pair?url=https%3A%2F%2Fexample.com&token=bdp_code";
  const receive = vi.fn();
  const before = location.href;
  const postMessage = vi.fn().mockResolvedValueOnce(input).mockResolvedValue("based://pair?url=https://example.com&token=bdo_owner");
  vi.stubGlobal("webkit", { messageHandlers: { basedCapture: { postMessage } } });
  const stop = subscribeNativePairing(receive);
  try {
    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(input));
    window.dispatchEvent(new Event("based:pair"));
    await Promise.resolve();
    expect(receive).toHaveBeenCalledTimes(1);
    expect(location.href).toBe(before);
  } finally { stop(); }
});

it("asks for one pairing link at a time, so an older answer never replaces a newer link (Astra Pro P7-033)", async () => {
  const link = (code: string) => `based://pair?url=https%3A%2F%2Fexample.com&token=bdp_${code}`;
  const receive = vi.fn(), answers: ((value: unknown) => void)[] = [];
  vi.stubGlobal("webkit", { messageHandlers: { basedCapture: { postMessage: () => new Promise((done) => answers.push(done)) } } });
  const stop = subscribeNativePairing(receive);
  try {
    window.dispatchEvent(new Event("based:pair"));
    window.dispatchEvent(new Event("pageshow"));
    expect(answers).toHaveLength(1);
    answers[0]!(link("old"));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!(link("new"));
    await vi.waitFor(() => expect(receive.mock.calls).toEqual([[link("old")], [link("new")]]));
    expect(answers).toHaveLength(2);
  } finally { stop(); }
});

it("goes on with the next item when the shell never answers for one, and asks for that one last", async () => {
  vi.useFakeTimers();
  const big = { source: "share", id: "big", at: 10, name: "Big.jpg", mime: "image/jpeg" };
  const note = (n: number) => ({ source: "share", id: "note-" + n, at: 20 + n, name: "Shared.txt", mime: "text/plain" });
  let queue = [big, note(1)];
  const reads: string[] = [], saved: string[] = [];
  const port: CapturePort = { postMessage(req) {
    if (req.op === "pending") return Promise.resolve([...queue]);
    if (req.op === "read") { reads.push(req.id); return req.id === "big" ? new Promise(() => undefined) : Promise.resolve(btoa("Buy milk")); }
    if (req.op === "done") queue = queue.filter((x) => x.id !== req.id);
    return Promise.resolve(true);
  } };
  const stop = startNativeInbox(async (c) => { saved.push(c.id); }, port);
  try {
    await vi.advanceTimersByTimeAsync(61_000);
    expect(saved).toEqual(["note-1"]);
    queue.push(note(2));
    window.dispatchEvent(new Event("based:capture-inbox"));
    await vi.advanceTimersByTimeAsync(10);
    expect(saved).toEqual(["note-1", "note-2"]);
    expect(reads).toEqual(["big", "note-1", "note-2", "big"]);
    expect(queue).toEqual([big]);
  } finally { stop(); vi.useRealTimers(); }
});

it("wer nicht mehr zuhört, meldet den nicht ab, der jetzt zuhört (R7-013)", async () => {
  let link: string | undefined;
  vi.stubGlobal("webkit", { messageHandlers: { basedCapture: { postMessage: async () => { const is = link; link = undefined; return is; } } } });
  const first = vi.fn(), second = vi.fn(), offFirst = subscribeNativePairing(first), offSecond = subscribeNativePairing(second);
  offFirst();
  await Promise.resolve();
  link = "based://pair?url=https%3A%2F%2Fexample.com&token=bdp_code";
  window.dispatchEvent(new Event("based:pair"));
  await vi.waitFor(() => expect(second).toHaveBeenCalledOnce());
  expect(first).not.toHaveBeenCalled();
  offSecond();
});
