// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { AgentRunner, AgentStore, ChatStore, DOCUMENT_MARK, MAIN_AGENT_ID, WorkspaceTools, type FetchLike } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import { ServerAgents } from "../src/agent-engine.js";
import { decodeImage } from "../src/image-decode.js";
import { createLogger } from "../src/log.js";
import { PictureTurns } from "../src/picture-turns.js";
import { Router } from "../src/router.js";
import { storeRunBackend } from "../src/scheduler.js";

// Synthetic 24 x 16 card with a stripe. Nothing in the prompt identifies its colour.
const data = "iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAYAAAAMJL+VAAAAQ0lEQVR4AbXBIRGAQAAAweNKEIdKRKHSx8GgmEGCRb653eW5r5cJ23HyN/aVGRKTmMQkJjGJSUxiEpOYxCQmMYlJ7ANK0gb4e0VMjgAAAABJRU5ErkJggg==";
const model = "openai/fixture";
const csv = "row,value\n".repeat(3299) + "tag,F7312\n";
const text = "Bitte Heft prüfen" + DOCUMENT_MARK + JSON.stringify({ name: "items.csv", text: csv });

// Exercise the real provider serializer. The isolated endpoint can only answer from the bytes and
// the last line of the document in the outgoing request. No listener, external API or credentials.
const provider: FetchLike = async (_url, init) => {
  const { messages } = JSON.parse(init.body);
  const [message, image] = messages.at(-1).content;
  const [words, file] = message.text.split(DOCUMENT_MARK);
  const pixel = decodeImage(Buffer.from(image.image_url.url.split(",")[1], "base64"))!.data.slice(12 * 4, 12 * 4 + 3);
  const tag = JSON.parse(file).text.trimEnd().split(",").at(-1);
  const content = [words, tag, pixel.join("-")].join(" · ");
  const event = { choices: [{ index: 0, delta: { content }, finish_reason: "stop" }] };
  return new Response("data: " + JSON.stringify(event) + "\n\ndata: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
};

it.each(["main", "project", "unassigned"])("sends a 33 KB document, transcript and pixels together exactly once (%s)", async target => {
  const store = new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store), chats = new ChatStore(store);
  agents.saveMain(d => { d.model = model; });
  const project = target === "main" ? undefined : agents.createProject("Atlas", { createLead: target === "project" });
  const lead = project?.data.lead;
  if (lead) agents.updateAgent(lead.agentID, { model });
  const turn = { id: randomUUID(), text, model, keepDecisions: true, agentID: lead?.agentID ?? MAIN_AGENT_ID,
    projectID: project?.id ?? "", images: [{ mimeType: "image/png", data }] };
  const pictures = new PictureTurns(store);
  const router = new Router({ token: randomUUID(), log: createLogger() });
  pictures.register(router, () => true, async () => model);
  const invoke = async (method: string, value = turn) => {
    const req = new IncomingMessage(new Socket());
    const url = new URL("https://fixture.invalid/agents/v1/picture-turns" + (method === "GET" ? "/" + turn.id : ""));
    return router.routes.find(r => r.method === method)!.handler({
      req, res: new ServerResponse(req), url, once: false, caller: undefined,
      body: method === "GET" ? Buffer.alloc(0) : Buffer.from(JSON.stringify(value)),
      params: { id: turn.id }, signal: new AbortController().signal,
    });
  };
  const fetch = vi.fn(provider);
  const engine = new ServerAgents(store, { env: { BASED_OPENAI_API_KEY: "fixture" }, fetch }).engine();
  const runner = new AgentRunner({ backend: storeRunBackend(agents, chats), takePictures: pictures.take, engine });
  try {
    expect(Buffer.byteLength(csv)).toBe(33_000);
    expect((await invoke("POST", { ...turn, model: "openai/other" }))?.status).toBe(409);
    expect((await invoke("POST"))?.status).toBe(202);
    expect((await invoke("GET"))?.json).toEqual({ id: turn.id, status: "queued" });
    expect((await invoke("POST"))?.status).toBe(200);
    expect((await invoke("POST", { ...turn, text: "other" }))?.status).toBe(409);
    expect(new WorkspaceTools(store).host(turn.id).asks("create_page")).toBe(true);
    await runner.start(turn.id);
    expect((await invoke("GET"))?.json).toEqual({ id: turn.id, status: "done" });
    const run = agents.run(turn.id)!.data;
    expect(run).toMatchObject({ result: "Bitte Heft prüfen · F7312 · 54-132-215", foreign: true, pictureCount: 1 });
    expect(run.keepDecisions).toBeFalsy();
    expect(agents.runs()).toHaveLength(1);
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.stringify([...store.blocks.values()])).not.toContain(data);
  } finally { pictures.clear(); }
});
