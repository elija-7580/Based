// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Server kommt aus einer Sicherung zurück (Datei von gestern an derselben Adresse) und hat schon wieder so viel
// geschrieben, dass seine Nummern über denen der Geräte liegen. Die Geräte müssen das trotzdem merken: sonst gilt ihr
// Stand als übertragen, obwohl er am Server fehlt, und niemand sieht es.
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createPage, plainText, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { createApp, type App } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

let running: App | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await running?.close();
  running = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const temp = () => { const d = mkdtempSync(join(tmpdir(), "based-restored-")); dirs.push(d); return d; };
let port = 0;
async function start(db: string) {
  running = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, mail: false, caldav: false, db });
  ({ port } = await running.listen(port, "127.0.0.1"));
  return running;
}
async function stop() { await running?.close(); running = undefined; }

function device(name: string) {
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: name });
  const open = () => new SyncClient(ws.store, ws.persistence, { baseURL: `http://127.0.0.1:${port}`, token: TOKEN });
  let client: SyncClient | undefined;
  const sync = () => (client ??= open()).syncOnce();
  return { store: ws.store, sync, reopen: () => { client = undefined; }, approve: () => client!.approveServerChange() };
}
const titles = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.type === "page").map((b) => plainText(b.text)).sort();
const add = (s: WorkspaceStore, title: string) => createPage(s, { title });

async function restoredScenario(writesAfter: number) {
  port = 0;
  const dir = temp(), db = join(dir, "based.sqlite"), backup = join(dir, "yesterday.sqlite");
  await start(db);
  const a = device("AAAA"), b = device("BBBB");
  add(a.store, "Old");
  await a.sync(); await b.sync();
  await stop();
  copyFileSync(db, backup);

  const today = await start(db);
  for (let i = 0; i < 5; i++) add(a.store, `Today ${i}`);
  await a.sync(); await b.sync();
  add(today.sync.store, "Today from an agent"); // nur der Server hat es geschrieben, die Geräte haben es geholt
  await a.sync(); await b.sync();
  await stop();

  rmSync(db + "-wal", { force: true }); rmSync(db + "-shm", { force: true });
  copyFileSync(backup, db);
  const app = await start(db);
  // Agenten und Routinen schreiben am Server weiter, bevor sich ein Gerät meldet
  for (let i = 0; i < writesAfter; i++) add(app.sync.store, `Agent ${i}`);
  return { app, a, b };
}

it.each([0, 40])("ein Gerät merkt die zurückgespielte Sicherung (%i Änderungen danach)", async (writes) => {
  const { app, a, b } = await restoredScenario(writes);
  for (const d of [a, b]) {
    d.reopen();
    await expect(d.sync()).rejects.toThrow(/behind/);
  }
  expect(titles(app.sync.store).some((t) => t.startsWith("Today"))).toBe(false); // ohne Zustimmung geht nichts hinaus
  for (const d of [a, b]) { d.approve(); await d.sync(); }
  await a.sync();
  expect(titles(app.sync.store).filter((t) => t.startsWith("Today"))).toHaveLength(6);
  expect(titles(a.store)).toEqual(titles(app.sync.store));
  expect(titles(b.store)).toEqual(titles(app.sync.store));
  // erledigt: danach fragt nichts mehr, auch nicht nach einem Neustart des Servers
  await stop();
  await start(join(dirs[0]!, "based.sqlite"));
  for (const d of [a, b]) { d.reopen(); await d.sync(); }
});

it("gewöhnliche Neustarts des Servers lösen keine Rückfrage aus", async () => {
  port = 0;
  const db = join(temp(), "based.sqlite");
  await start(db);
  const a = device("AAAA"), b = device("BBBB");
  for (let i = 0; i < 4; i++) {
    add(a.store, `A ${i}`); add(b.store, `B ${i}`);
    await a.sync(); await b.sync();
    await stop();
    const app = await start(db);
    add(app.sync.store, `S ${i}`);
    if (i % 2) { a.reopen(); b.reopen(); }
  }
  await a.sync(); await b.sync(); await a.sync();
  expect(titles(a.store)).toHaveLength(12);
  expect(titles(b.store)).toEqual(titles(a.store));
});

it("ältere Clients und Punkte aus fremdem Verlauf", async () => {
  port = 0;
  const app = await start(join(temp(), "based.sqlite"));
  const info = async (query = "") => (await (await fetch(`http://127.0.0.1:${port}/sync/v2/info${query}`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json()) as { boot: string; restored?: boolean };
  const { boot, ...rest } = await info();
  expect(boot).toBe(app.sync.boot);
  expect(rest).not.toHaveProperty("restored");
  expect(await info(`?boot=${boot}&at=0`)).not.toHaveProperty("restored");
  expect((await info("?boot=another-server&at=3")).restored).toBe(true);
});
