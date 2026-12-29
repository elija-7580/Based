// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { randomUUID } from "node:crypto";
import { AgentStore, ChatStore, MAIN_AGENT_ID, ScriptedEngine, type ChatImage } from "@based/brain";
import { afterEach, expect, it, vi } from "vitest";
import { get, post, startApp } from "./helpers.js";

const images: ChatImage[] = [
  { mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" },
  { mimeType: "image/jpeg", data: "/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==" },
];
const model = "openai/mock";
const message = () => ({ id: randomUUID(), agentID: MAIN_AGENT_ID, projectID: "", model, text: "Which colour?", images });
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

async function setup(imageInput = true) {
  const engine = Object.assign(new ScriptedEngine({ script: [{ text: "The stripe is blue." }] }), { modelRef: model, imageInput });
  const app = await startApp({ scheduleEvery: false, agentEngine: () => () => engine });
  cleanup.push(() => app.close());
  const agents = new AgentStore(app.sync.store);
  agents.saveMain(d => { d.model = model; });
  const endpoint = app.url + "/agents/v1/picture-turns";
  const finish = async (id: string, status = "done") => {
    await app.scheduler.cycle();
    await vi.waitFor(() => expect(agents.run(id)?.data.status).toBe(status), { timeout: 5000 });
    expect((await get(endpoint + "/" + id)).body).toEqual({ id, status });
  };
  return { app, agents, engine, endpoint, finish };
}

it("delivers one picture turn to the main conversation, even after an acknowledgement was lost", async () => {
  const { app, agents, engine, endpoint, finish } = await setup();
  const turn = message();
  expect((await post(endpoint, turn, {})).status).toBe(401);
  expect((await post(endpoint, { ...turn, images: [] })).status).toBe(400);
  expect((await post(endpoint, { ...turn, model: "openai/other" })).status).toBe(409);
  expect(agents.runs()).toHaveLength(0);
  expect((await post(endpoint, turn)).status).toBe(202);
  expect((await post(endpoint, turn)).status).toBe(200);
  await finish(turn.id);
  const run = agents.run(turn.id)!;
  expect(run.data).toMatchObject({ conversation: "main", pictureCount: 2, foreign: true });
  expect(engine.requests.map(r => r.images)).toEqual([images]);
  const log = new ChatStore(app.sync.store).load(run.data.chatID!);
  for (const image of images) expect(JSON.stringify([log, agents.snapshot(), [...app.sync.store.blocks.values()]])).not.toContain(image.data);
});

it("pins project messages to their lead and rejects a changed recipient during queueing", async () => {
  const { agents, engine, endpoint, finish } = await setup();
  const east = agents.createProject("Atlas", { createLead: true });
  const west = agents.createProject("Atlas", { createLead: true });
  const lead = east.data.lead!;
  const agent = agents.agents().find(a => a.id === lead.agentID)!;
  agents.updateAgent(agent.id, { model });
  const turn = { ...message(), projectID: east.id, ...lead };
  expect((await post(endpoint, { ...turn, projectID: west.id })).status).toBe(409);
  expect((await post(endpoint, turn)).status).toBe(202);
  await finish(turn.id);
  expect(agents.run(turn.id)?.data).toMatchObject({ projectID: east.id, agentID: lead.agentID, pictureCount: 2 });
  const queued = { ...turn, id: randomUUID() };
  expect((await post(endpoint, queued)).status).toBe(202);
  agents.updateProject(east.id, { lead: west.data.lead! });
  await finish(queued.id, "failed");
  expect(engine.requests.map(r => r.images)).toEqual([images]);
});

it("does not replay captions on unsupported models or when the executing process lost its images", async () => {
  const { agents, engine, endpoint, finish } = await setup(false);
  const turn = message();
  expect((await post(endpoint, turn)).status).toBe(202);
  await finish(turn.id, "failed");
  expect(() => agents.restartRun(turn.id)).toThrow("pictures");
  const lost = agents.say("lost", { pictures: { count: 1, model } });
  await finish(lost.id, "failed");
  expect(agents.run(lost.id)?.data.result).toContain("no longer available");
  expect(engine.requests).toHaveLength(0);
});
