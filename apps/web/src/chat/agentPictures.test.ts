// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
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

async function setup() {
  const agent = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  agent.saveMain(d => { d.model = "openai/mock"; });
  vi.spyOn(syncConfig, "get").mockReturnValue({ url: "https://workspace.example", token: "test" });
  vi.spyOn(serverRuntime(), "owns").mockReturnValue(true);
  const target = pictureTarget(agent.snapshot(), "");
  const draft = new PictureDraft();
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await draft.addFiles([new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "test.png", { type: "image/png" })], target.key);
  expect(draft.snapshot().images).toHaveLength(1);
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    const { id } = JSON.parse(String(init.body));
    return Response.json({ id, status: "done" });
  });
  vi.stubGlobal("fetch", request);
  return { request, send: (text = "", delivery?: { id: string; handOff?: true }) => sendAgentPictures(draft, text, target, undefined, delivery) };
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

it("uses a new ID once the run of a known one has failed", async () => {
  const { request, send } = await setup();
  request.mockResolvedValueOnce(Response.json({ id: "note-3", status: "failed" }));
  await expect(send("Board", { id: "note-3", handOff: true })).rejects.toThrow("Picture message failed");
  await send("Board", { id: "note-3", handOff: true });
  const ids = request.mock.calls.map(([, init]) => JSON.parse(String(init.body)).id as string);
  expect(ids[0]).toBe("note-3");
  expect(ids[1]).not.toBe("note-3");
});
