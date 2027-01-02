// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { installChunkReload, reloadWhenBack, type ChunkReloadHost } from "./chunkReload.js";

const page = (hash: string) => `<script type="module" crossorigin src="/assets/index-${hash}.js"></script>`;

function setup(over: Partial<ChunkReloadHost> = {}, unsaved: () => boolean | Promise<boolean> = () => false) {
  const kept = new Map<string, string>();
  let fire = () => {};
  let now = 1_000_000;
  const reload = vi.fn();
  installChunkReload(unsaved, {
    addEventListener: (_type, fn) => { fire = fn; },
    entry: () => "/assets/index-alt.js",
    fetchIndex: () => Promise.resolve(page("neu")),
    storage: () => ({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) }),
    reload,
    now: () => now,
    settle: () => Promise.resolve(),
    ...over,
  });
  return { reload, later: (ms: number) => { now += ms; }, fail: async () => { fire(); await new Promise((r) => setTimeout(r)); } };
}

test("fehlt ein Teil nach einem App-Update, lädt das Fenster einmal neu", async () => {
  const s = setup();
  await s.fail();
  await s.fail();
  expect(s.reload).toHaveBeenCalledTimes(1);
  s.later(61_000);
  await s.fail();
  expect(s.reload).toHaveBeenCalledTimes(2);
});

test("gleiche Fassung, offline oder fremde Seite davor: kein Neuladen", async () => {
  for (const fetchIndex of [() => Promise.resolve(page("alt")), () => Promise.reject(new Error("offline")), () => Promise.resolve("<h1>Sign in</h1>"), () => Promise.resolve(undefined)]) {
    const s = setup({ fetchIndex });
    await s.fail();
    expect(s.reload).not.toHaveBeenCalled();
  }
});

test("Ungespeichertes geht vor, auch wenn es während der Prüfung entsteht", async () => {
  const before = setup({}, () => true);
  await before.fail();
  expect(before.reload).not.toHaveBeenCalled();
  let dirty = false;
  const during = setup({ fetchIndex: () => { dirty = true; return Promise.resolve(page("neu")); } }, () => dirty);
  await during.fail();
  expect(during.reload).not.toHaveBeenCalled();
});

test("was noch geschrieben wird, wartet das Nachladen ab; bleibt danach etwas offen, lädt es nicht", async () => {
  const written = setup({}, async () => false);
  await written.fail();
  expect(written.reload).toHaveBeenCalledOnce();
  const open = setup({}, async () => true);
  await open.fail();
  expect(open.reload).not.toHaveBeenCalled();
  // Die Eingabe entsteht, während der Server antwortet.
  let typed = false;
  const during = setup({ fetchIndex: () => { typed = true; return Promise.resolve(page("neu")); } }, async () => typed);
  await during.fail();
  expect(during.reload).not.toHaveBeenCalled();
});

test("verlässt jemand die Seite, während Teile laden, fragt sie nichts mehr ab", async () => {
  const fetchIndex = vi.fn(() => Promise.resolve(page("neu")));
  const s = setup({ fetchIndex, settle: () => new Promise(() => undefined) });
  await s.fail();
  expect(fetchIndex).not.toHaveBeenCalled();
});

test("der Workspace ging ohne Verbindung nicht auf: neu laden, sobald der Server wieder da ist, nicht in einer Schleife", async () => {
  const kept = new Map<string, string>();
  let now = 1_000_000, tick = () => {}, html = "", dirty = false;
  const reload = vi.fn();
  const step = async (ms = 2000) => { now += ms; tick(); await new Promise((r) => setTimeout(r)); };
  reloadWhenBack(() => dirty, {
    addEventListener: () => {}, entry: () => "/assets/index-alt.js", reload, now: () => now,
    fetchIndex: () => (html ? Promise.resolve(html) : Promise.reject(new Error("offline"))),
    storage: () => ({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) }),
    settle: () => new Promise((r) => { tick = r; }),
  });
  await step();
  expect(reload).not.toHaveBeenCalled();
  html = page("alt");
  dirty = true;
  await step();
  expect(reload).not.toHaveBeenCalled();
  dirty = false;
  await step();
  await step();
  expect(reload).toHaveBeenCalledTimes(1);
  await step(61_000);
  expect(reload).toHaveBeenCalledTimes(2);
});

test("main.tsx gibt dem Neuladen von selbst dieselbe Prüfung wie dem Knopf, ohne die Freigabe für den Browser", () => {
  // main.tsx startet beim Laden ganz Based, deshalb gilt hier der Quelltext.
  const main = readFileSync(join(import.meta.dirname, "..", "main.tsx"), "utf8");
  expect(main).toMatch(/^ *installSafeReload\(\{/m);
  expect(main).toMatch(/^ *installChunkReload\(wouldLose\);/m);
  expect(main).not.toContain("isLeaving");
});
