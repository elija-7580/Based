// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { AgentStore, ScriptedEngine } from "@based/brain";
import { derivedID, MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { PictureDraft } from "../components/PictureDraft.js";
import { syncConfig } from "../shell/storage.js";
import { pictureTarget, sendAgentPictures } from "./agentPictures.js";
import { serverRuntime } from "./serverRuntime.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const running = { PictureDraft, syncConfig, pictureTarget, sendAgentPictures, serverRuntime };
/** The app after a restart: new modules that remember no earlier attempt. */
async function restarted(): Promise<typeof running> {
  vi.resetModules();
  return { ...await import("../components/PictureDraft.js"), ...await import("../shell/storage.js"), ...await import("./agentPictures.js"), ...await import("./serverRuntime.js") };
}
/** The IDs of all uploads, in order. */
const uploads = (request: { mock: { calls: [string, RequestInit][] } }) => request.mock.calls
  .filter(([, init]) => init.method === "POST").map(([, init]) => JSON.parse(String(init.body)).id as string);

async function setup({ app = running, model = "openai/mock", server = { url: "https://workspace.example", token: "test" } } = {}) {
  const agent = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  agent.saveMain(d => { d.model = model; });
  vi.spyOn(app.syncConfig, "get").mockReturnValue(server);
  vi.spyOn(app.serverRuntime(), "owns").mockReturnValue(true);
  const target = app.pictureTarget(agent.snapshot(), "");
  const draft = new app.PictureDraft();
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await draft.addFiles([new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "test.png", { type: "image/png" })], target.key);
  expect(draft.snapshot().images).toHaveLength(1);
  const request = vi.fn(async (_url: string, init: RequestInit): Promise<Response> => {
    const { id } = JSON.parse(String(init.body));
    return Response.json({ id, status: "done" });
  });
  vi.stubGlobal("fetch", request);
  return { request, send: (text = "", delivery?: { id: string; handOff?: true }) => app.sendAgentPictures(draft, text, target, undefined, delivery) };
}

it.each([
  [400, "PNG or JPEG"], [401, "Sign in"], [403, "account"], [404, "server address"],
  [409, "Sync first"], [413, "too large"], [429, "busy"],
] as const)("identifies a rejected upload (%i) and allows a corrected caption", async (status, reason) => {
  const { request, send } = await setup();
  request.mockResolvedValueOnce(Response.json({ error: "private response" }, { status }));
  const failure = await send("First").catch((error: Error) => error.message);
  expect(failure).toContain("Picture upload (HTTP " + status + ")");
  expect(failure).toContain(reason);
  expect(failure).toContain("Pictures kept");
  expect(failure).not.toContain("private response");
  await send("Corrected");
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(request.mock.calls[1]![1].body))).toMatchObject({ text: "Corrected", images: [{ mimeType: "image/png" }] });
});

it("distinguishes an inactive queue from a model conflict", async () => {
  const { request, send } = await setup();
  request.mockResolvedValueOnce(Response.json({ error: "A server that runs this queue is required." }, { status: 409 }));
  await expect(send()).rejects.toThrow("cannot run picture messages");
});

it("does not re-upload a confirmed message when the status route loses the receipt", async () => {
  const { request, send } = await setup();
  vi.useFakeTimers();
  let id = "";
  request.mockImplementationOnce(async (_url, init) => {
    const body = JSON.parse(String(init.body));
    id = body.id;
    return Response.json({ id, status: "queued" }, { status: 202 });
  }).mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  const result = expect(send()).rejects.toThrow("Picture status check (HTTP 404)");
  await vi.advanceTimersByTimeAsync(2000);
  await result;
  await expect(send()).rejects.toThrow("Picture status check (HTTP 404)");
  request.mockResolvedValueOnce(Response.json({ id, status: "done" }));
  await send();
  expect(request.mock.calls.map(([, init]) => init.method ?? "GET")).toEqual(["POST", "GET", "GET", "GET"]);
  for (const [url] of request.mock.calls.slice(1)) expect(url).toBe("https://workspace.example/agents/v1/picture-turns/" + id);
});

it("keeps an uncertain upload bound to its original caption and ID", async () => {
  const { request, send } = await setup();
  request.mockRejectedValueOnce(new Error("lost receipt"));
  await expect(send("Original")).rejects.toThrow("Check the conversation");
  await expect(send("Edited")).rejects.toThrow("Check the conversation");
  expect(request).toHaveBeenCalledTimes(1);
  const { id } = JSON.parse(String(request.mock.calls[0]![1].body));
  request.mockResolvedValueOnce(Response.json({ id, status: "done" }));
  await send("Original");
  expect(request.mock.calls[1]![0]).toContain("/picture-turns/" + id);
  expect(request.mock.calls[1]![1].body).toBeUndefined();
});

it("hands a picture over under the caller's ID and returns once the server has it", async () => {
  const { request, send } = await setup();
  request.mockResolvedValueOnce(Response.json({ id: "note-1", status: "queued" }, { status: 202 }));
  await send("Board", { id: "note-1", handOff: true });
  expect(request).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(request.mock.calls[0]![1].body))).toMatchObject({ id: "note-1", text: "Board" });
});

it("finds a handed over picture again after a lost reply instead of uploading it twice", async () => {
  const { request, send } = await setup();
  request.mockRejectedValueOnce(new Error("lost receipt"));
  await expect(send("Board", { id: "note-2", handOff: true })).rejects.toThrow("Check the conversation");
  request.mockResolvedValueOnce(Response.json({ id: "note-2", status: "running" }));
  await send("Board", { id: "note-2", handOff: true });
  expect(request.mock.calls.map(([, init]) => init.method ?? "GET")).toEqual(["POST", "GET"]);
  expect(request.mock.calls[1]![0]).toBe("https://workspace.example/agents/v1/picture-turns/note-2");
});

it("names a message that arrived before the choice changed, and sends changed words as a new one", async () => {
  const { request, send } = await setup();
  request.mockResolvedValueOnce(Response.json({ error: "This picture message already arrived with another model or account." }, { status: 409 }));
  const failure = await send("Board", { id: "note-3", handOff: true }).catch((error: Error) => error.message);
  expect(failure).toContain("already reached the main agent with an earlier model or account");
  expect(failure).toContain("change its text");
  expect(failure).toContain("Pictures kept");
  expect(failure).not.toContain("HTTP");
  await send("Board, sorted", { id: "note-4", handOff: true });
  expect(uploads(request)).toEqual(["note-3", "note-4"]);
});

it.each([["failed", "Picture message failed"], ["cancelled", "Picture message canceled"]] as const)(
  "reports a %s run, and finds the next message again after a lost receipt and a restart", async (status, reason) => {
    const id = "note-" + status, next = derivedID("message-retry-v1", id), delivery = { id, handOff: true } as const;
    const before = await setup();
    before.request.mockResolvedValueOnce(Response.json({ id, status })).mockRejectedValueOnce(new Error("lost receipt"));
    await expect(before.send("Board", delivery)).rejects.toThrow(reason);
    expect(uploads(before.request), "nothing goes out again by itself").toEqual([id]);
    await expect(before.send("Board", delivery)).rejects.toThrow("Check the conversation");
    expect(uploads(before.request)).toEqual([id, next]);

    const after = await setup({ app: await restarted() });
    after.request.mockResolvedValueOnce(Response.json({ id, status })).mockResolvedValueOnce(Response.json({ id: next, status: "running" }));
    await expect(after.send("Board", delivery)).rejects.toThrow(reason);
    await after.send("Board", delivery);
    expect(uploads(after.request), "the same two messages, no third").toEqual([id, next]);
  });

it("adds no second message on the real server: changed model, lost receipts, a failed run and a restart", async () => {
  // Without its types: the server is checked with its own (as in tasks/runtime.test.ts).
  const { startApp, TOKEN } = await vi.importActual<{ startApp(o: object): Promise<{ url: string; sync: { store: WorkspaceStore }; close(): Promise<void> }>; TOKEN: string }>("../../../server/test/helpers.ts");
  const engine = Object.assign(new ScriptedEngine({ script: [{ text: "Noted." }] }), { modelRef: "openai/one", imageInput: true });
  const online = fetch, server = await startApp({ scheduleEvery: false, agentEngine: () => () => engine });
  const agents = new AgentStore(server.sync.store), line = { cut: false };
  const runs = () => agents.runs().map(r => r.id).sort();
  const phone = async (model: string, app = running) => {
    agents.saveMain(d => { d.model = model; });
    const { request, send } = await setup({ app, model, server: { url: server.url, token: TOKEN } });
    request.mockImplementation(async (url, init) => {
      const reply = await online(url, { ...init, signal: null });
      if (line.cut) throw new Error("lost receipt");
      return reply;
    });
    return send;
  };
  const note = (id: string) => ({ id, handOff: true } as const);
  const first = crypto.randomUUID(), changed = crypto.randomUUID(), next = derivedID("message-retry-v1", changed);
  try {
    line.cut = true;
    await expect((await phone("openai/one"))("Board", note(first))).rejects.toThrow("Check the conversation");
    line.cut = false;
    expect(runs(), "it arrived, only the receipt is missing").toEqual([first]);

    const send = await phone("openai/two");
    for (let tap = 0; tap < 2; tap++) await expect(send("Board", note(first))).rejects.toThrow("already reached the main agent with an earlier model or account");
    expect(runs()).toEqual([first]);
    await send("Board, sorted", note(changed));
    expect(runs()).toEqual([first, changed].sort());

    agents.updateRun(changed, { status: "failed" });
    await expect(send("Board, sorted", note(changed))).rejects.toThrow("Picture message failed");
    expect(runs()).toHaveLength(2);
    line.cut = true;
    await expect(send("Board, sorted", note(changed))).rejects.toThrow("Check the conversation");
    line.cut = false;
    expect(runs()).toEqual([first, changed, next].sort());

    const again = await phone("openai/two", await restarted());
    await expect(again("Board, sorted", note(changed))).rejects.toThrow("Picture message failed");
    await again("Board, sorted", note(changed));
    expect(runs(), "found again, not sent again").toEqual([first, changed, next].sort());
  } finally { await server.close(); }
}, 30_000); // loads the whole server
