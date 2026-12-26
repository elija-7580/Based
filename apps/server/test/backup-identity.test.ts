// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wiederherstellen spielt genau die Sicherung aus der Vorschau ein: liegt unter dem Namen inzwischen etwas anderes oder
// nichts mehr, bleibt alles, wie es ist.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARCHIVE_VERSION, createPage, encodeArchive } from "@based/core";
import { afterEach, expect, it } from "vitest";
import { startApp, TOKEN } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "based-backups-"));
  const app = await startApp({ backupDir: dir, backupEvery: 3_600_000, backupDelay: 3_600_000 });
  apps.push(app);
  const store = app.sync.store, page = createPage(store, { title: "Before" });
  const call = async (path: string, method = "GET", body?: string) => {
    const r = await fetch(app.url + path, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, ...(body !== undefined ? { body } : {}) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
  const { name } = (await call("/backups", "POST")).body.snapshot as { name: string };
  store.setText(page, "After");
  const preview = await call(`/backups/${name}/preview`);
  // Der Stand vor dem Wiederherstellen bekommt einen eigenen Namen.
  await new Promise((r) => setTimeout(r, 1100));
  const files = () => readdirSync(join(dir, "snapshots"));
  return { store, page, name, id: preview.body.id as string, file: join(dir, "snapshots", name), files, call, restore: (body?: string) => call(`/backups/${name}/restore`, "POST", body), text: () => store.blocks.get(page)?.text };
}

it("dieselbe Sicherung wie in der Vorschau wird eingespielt", async () => {
  const s = await setup();
  expect(s.id).toMatch(/^[0-9a-f]{64}$/);
  expect((await s.call(`/backups/${s.name}/preview`)).body.id).toBe(s.id);
  expect((await s.restore(JSON.stringify({ id: s.id }))).status).toBe(200);
  expect(s.text()).toBe("Before");
});

it("liegt unter dem Namen etwas anderes oder nichts mehr, wird abgelehnt und nichts geändert", async () => {
  const s = await setup(), before = s.files();
  writeFileSync(s.file, encodeArchive(s.store.exportRecords(), "Another", ARCHIVE_VERSION, 0, new Date(0)));
  const refused = await s.restore(JSON.stringify({ id: s.id }));
  expect(refused).toEqual({ status: 409, body: { error: "This backup is no longer the one from the preview. Nothing was restored. Choose a backup again." } });
  expect(s.files()).toEqual(before);
  rmSync(s.file);
  expect((await s.restore(JSON.stringify({ id: s.id }))).status).toBe(409);
  expect(s.text()).toBe("After");
});

it("ohne Kennung wie bisher; eine unlesbare Angabe spielt nichts ein", async () => {
  const s = await setup();
  for (const bad of ["{", "[]", "null", JSON.stringify({ id: 5 }), JSON.stringify({ id: "" })]) expect((await s.restore(bad)).status, bad).toBe(400);
  expect(s.text()).toBe("After");
  expect((await s.restore()).status).toBe(200);
  expect(s.text()).toBe("Before");
});
