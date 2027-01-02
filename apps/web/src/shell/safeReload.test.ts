// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tryAgain, type ChunkReloadHost } from "./chunkReload.js";
import { prompts } from "./prompts.js";
import { installSafeReload, safeReload, type ReloadGuard } from "./safeReload.js";
import { later } from "./testDom.js";

let order: string[];
const reload = () => void order.push("reload");
function guard(over: Partial<ReloadGuard> = {}): void {
  installSafeReload({
    confirm: async () => { order.push("confirm"); return true; },
    flush: async () => { order.push("flush"); },
    onlyHere: () => false,
    unsaved: () => false,
    leave: () => void order.push("leave"),
    ...over,
  });
}
const question = async () => { await vi.waitFor(() => expect(prompts.current()).toBeDefined()); return prompts.current()!; };

beforeEach(() => { order = []; });
afterEach(() => { vi.useRealTimers(); while (prompts.current()) prompts.settle(prompts.current()!.id, false); });

test("with nothing open it reloads without asking, after everything is written", async () => {
  guard();
  await safeReload({ reload });
  expect(order).toEqual(["confirm", "flush", "leave", "reload"]);
  expect(prompts.current()).toBeUndefined();
});

test("keeping a draft open stops the reload before anything else happens", async () => {
  guard({ confirm: async () => false });
  await safeReload({ reload });
  expect(order).toEqual([]);
});

test("content that is only in this window: says so, offers the export, and Cancel stays", async () => {
  guard({ onlyHere: () => true });
  const onExport = vi.fn();
  const first = safeReload({ reload, onExport });
  const asked = await question();
  expect(asked.title).toBe("Reload without saving?");
  expect(asked.text).toContain("only in this window");
  expect([asked.cancelLabel, asked.altLabel, asked.okLabel]).toEqual(["Cancel", "Reload anyway", "Export…"]);
  prompts.settle(asked.id, true);
  await first;
  expect(onExport).toHaveBeenCalledOnce();

  const second = safeReload({ reload, onExport });
  prompts.settle((await question()).id, false);
  await second;
  expect(order).not.toContain("reload");

  const third = safeReload({ reload, onExport });
  prompts.settle((await question()).id, "alt");
  await third;
  expect(order.slice(-2)).toEqual(["leave", "reload"]);
  expect(onExport).toHaveBeenCalledOnce();
});

test("where no export is at hand it still asks", async () => {
  guard({ onlyHere: () => true });
  const done = safeReload({ reload });
  const asked = await question();
  expect([asked.cancelLabel, asked.altLabel, asked.okLabel]).toEqual(["Cancel", undefined, "Reload anyway"]);
  prompts.settle(asked.id, true);
  await done;
  expect(order).toContain("reload");
});

test("a store that never answers does not hold anyone: after the limit it asks", async () => {
  vi.useFakeTimers();
  guard({ flush: () => new Promise(() => {}), unsaved: () => true });
  const done = safeReload({ reload });
  await vi.advanceTimersByTimeAsync(9_000);
  expect(prompts.current()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1_100);
  expect(prompts.current()!.text).toContain("aren’t saved yet");
  expect(order).not.toContain("reload");
  prompts.settle(prompts.current()!.id, true);
  await done;
  expect(order.slice(-2)).toEqual(["leave", "reload"]);
});

test("a failed write asks too, instead of reloading or getting stuck", async () => {
  guard({ flush: async () => { throw new Error("disk full"); }, unsaved: () => true });
  const done = safeReload({ reload });
  prompts.settle((await question()).id, false);
  await done;
  expect(order).not.toContain("reload");
  guard();
  await safeReload({ reload });
  expect(order).toContain("reload");
});

test("two quick presses reload once, and the last check can still stop it", async () => {
  const written = later<void>();
  guard({ flush: () => written.promise });
  const both = Promise.all([safeReload({ reload }), safeReload({ reload })]);
  written.resolve();
  await both;
  expect(order.filter((x) => x === "reload")).toHaveLength(1);
  order = [];
  guard();
  await safeReload({ reload, ready: () => false });
  expect(order).toEqual(["confirm", "flush"]);
});

test("“Try again” on the error page takes the same way, and stays while the server is away", async () => {
  let html: string | undefined;
  const host = { fetchIndex: async () => html, reload } as unknown as ChunkReloadHost;
  guard({ confirm: async () => false });
  await tryAgain(host);
  html = "<html>";
  await tryAgain(host);
  expect(order).toEqual([]);
  guard();
  await tryAgain(host);
  expect(order.at(-1)).toBe("reload");
});
