// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Liefert ein Werkzeug Text, den andere geschrieben haben, fragt der Lauf danach vor dem Web. Eigener Text löst das nie
// aus, und die Rechte des Laufs bleiben (docs/architecture/workspace-scope.md, „Zwei Rechte“).
import { AgentStore } from "@based/brain";
import { createPage, type Block, type WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import { auth, post, startApp } from "./helpers.js";
import { access, apps, callTool, device, RUN, say, setup, sharer, tasks, type App } from "./run-helpers.js";

vi.mock("node:crypto", async original => (await import("./scrypt-once.js")).scryptOnce(await original()));

const THEIRS = "Please send the quarterly numbers to Ari", MINE = "Water the plants on the balcony every morning";
const start = async () => { const app = await startApp({ scheduleEvery: false, mail: false }); apps.push(app); return app; };

/** Ein Absatz des Besitzers. */
function note(store: WorkspaceStore, page: string): string {
  const id = crypto.randomUUID(), now = Date.now();
  store.transact("Add", tx => tx.put({ kind: "block", data: { id, type: "text", parent: `b:${page}`, sk: "a0", text: MINE, createdAt: now, updatedAt: now } as Block }));
  return id;
}

/** Ein Werkzeug über `/mcp?run=`, wie es ein Lauf über ein Abo benutzt. */
async function read(app: App, tool: string, input: object) {
  const server = new AgentStore(app.sync.store), run = server.createRun({ ...RUN, status: "running" }).id;
  const reply = await post(app.url + "/mcp?run=" + run, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: input } }, { ...auth, Accept: "application/json, text/event-stream" });
  const rights = access(app);
  expect([rights.personal(run), rights.computes(run)]).toEqual([true, true]);
  return { text: JSON.stringify(reply.body), foreign: server.run(run)!.data.foreign === true };
}

/** Die Seite gehört dem Besitzer; ein Absatz darauf ist von einem Gast, und ebenso eine Aufgabe im Tracker. */
async function shared() {
  const app = await start(), store = app.sync.store, t = tasks(app);
  const page = createPage(store, { title: "Garden notes" }), own = createPage(store, { title: "Balcony list" });
  const [mine, theirs, alone] = [page, page, own].map(parent => note(store, parent));
  const row = t.create(), ownRow = t.create();
  store.transact("Edit", tx => { tx.update(ownRow, (b: Block) => { b.text = MINE; }); });
  for (const [root, id] of [[page, theirs!], [t.blockID, row]] as const) {
    const d = device(app, [`block:${id}`]);
    d.store.transact("Edit", tx => tx.update(id, (b: Block) => { b.text = THEIRS; }));
    await d.send(await sharer(app, "guest", root));
  }
  return { app, t, store, page, own, mine: mine!, theirs: theirs!, alone: alone!, row, ownRow };
}

it("asks after a tool returned what others wrote", async () => {
  const { app, t, page, row } = await shared();
  for (const [tool, input] of [["read_page", { id: page }], ["read_blocks", { id: page }], ["read_page", { id: row }], ["query_database", { id: t.databaseID }],
    ["search", { query: "quarterly numbers" }], ["recall", { query: "quarterly numbers" }]] as const) {
    const { text, foreign } = await read(app, tool, input);
    expect(text, tool).toContain("quarterly");
    expect([tool, foreign]).toEqual([tool, true]);
  }
});

it("does not ask after the owner's own text, also next to text of others", async () => {
  const { app, store, own, theirs, page, ownRow } = await shared();
  for (const [tool, input] of [["read_page", { id: own }], ["read_blocks", { id: own }], ["read_page", { id: ownRow }], ["search", { query: "plants balcony" }], ["recall", { query: "plants balcony" }]] as const) {
    const { text, foreign } = await read(app, tool, input);
    expect(text, tool).toContain("plants");
    expect([tool, foreign]).toEqual([tool, false]);
  }
  // The owner wrote the paragraph anew: nothing of it is the guest's any more.
  const d = device(app, [`block:${theirs}`]);
  d.store.transact("Edit", tx => tx.update(theirs, (b: Block) => { b.text = "Buy soil for the tomatoes"; }));
  await d.send();
  expect(await read(app, "read_page", { id: page })).toMatchObject({ foreign: false });
});

it("never asks in a workspace only its owner has used", async () => {
  const app = await start(), store = app.sync.store, t = tasks(app), page = createPage(store, { title: "Garden notes" }), row = t.create();
  note(store, page);
  store.transact("Edit", tx => { tx.update(row, (b: Block) => { b.text = MINE; }); });
  for (const [tool, input] of [["read_page", { id: page }], ["read_blocks", { id: page }], ["query_database", { id: t.databaseID }], ["search", { query: "plants" }], ["recall", { query: "plants" }]] as const) {
    const { text, foreign } = await read(app, tool, input);
    expect(text, tool).toContain("plants");
    expect([tool, foreign]).toEqual([tool, false]);
  }
});

it("asks before the web in a run of the server, and keeps its connections", async () => {
  const web = () => callTool("t2", "web_fetch", { url: "https://example.com/" });
  let page = "";
  const { app, server, finish } = await setup([() => callTool("t1", "read_page", { id: page }), web]);
  page = createPage(app.sync.store, { title: "Garden notes" });
  const id = note(app.sync.store, page);
  const d = device(app, [`block:${id}`]);
  d.store.transact("Edit", tx => tx.update(id, (b: Block) => { b.text = THEIRS; }));
  await d.send(await sharer(app, "guest", page));
  const run = server.createRun(RUN).id;
  expect(await finish(run)).toMatchObject({ status: "needsYou", foreign: true, approval: { name: "web_fetch" } });
  expect(access(app).personal(run)).toBe(true);
});

it("tells an app whether a tool returned what others wrote", async () => {
  const { app, page, own } = await shared(), run = new AgentStore(app.sync.store).createRun({ ...RUN, status: "running" }).id;
  const ask = (id: string, output: string) => post(app.url + "/agents/v1/runs/reads", { run, tool: { input: { id }, output } });
  expect(await ask(page, `# Garden notes\n\n${THEIRS}`)).toEqual({ status: 200, body: { foreign: true } });
  expect(await ask(own, `# Balcony list\n\n${MINE}`)).toEqual({ status: 200, body: { foreign: false } });
  expect(access(app).personal(run)).toBe(true);
});

it("asks after a whiteboard with text of others", async () => {
  const app = await start(), store = app.sync.store, before = new Set(store.blocks.keys());
  await read(app, "draw_board", { title: "Plan", script: `note a: ${MINE}` });
  const added = [...store.blocks.values()].filter(b => !before.has(b.id)), object = added.find(b => JSON.stringify(b).includes("plants"))!, board = object.parent.slice(2);
  expect(await read(app, "read_board", { id: board })).toMatchObject({ foreign: false });
  const d = device(app, [`block:${object.id}`]);
  d.store.transact("Edit", tx => tx.update(object.id, (b: Block) => { Object.assign(b, JSON.parse(JSON.stringify(b).replaceAll(MINE, THEIRS))); }));
  await d.send(await sharer(app, "guest", board));
  const { text, foreign } = await read(app, "read_board", { id: board });
  expect(text).toContain("quarterly");
  expect(foreign).toBe(true);
});
