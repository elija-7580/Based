// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tryAgain, type ChunkReloadHost } from "./chunkReload.js";
import { prompts } from "./prompts.js";
import { installSafeReload, isLeaving, leaveNow, safeReload, wouldLose, type ReloadGuard } from "./safeReload.js";
import { installUnloadGuard } from "./unloadGuard.js";
import { later } from "./testDom.js";

let order: string[];
/** `beforeunload` kommt erst danach; bis dahin gilt die Freigabe. */
const reload = () => void order.push(isLeaving() ? "reload" : "reload without release");
function guard(over: Partial<ReloadGuard> = {}): void {
  installSafeReload({
    confirm: async () => { order.push("confirm"); return true; },
    flush: async () => { order.push("flush"); },
    onlyHere: () => false,
    unsaved: () => false,
    ...over,
  });
}
const question = async () => { await vi.waitFor(() => expect(prompts.current()).toBeDefined()); return prompts.current()!; };

beforeEach(() => { order = []; });
afterEach(() => { dispatchEvent(new Event("beforeunload")); vi.useRealTimers(); while (prompts.current()) prompts.settle(prompts.current()!.id, false); });

test("with nothing open it reloads without asking, after everything is written", async () => {
  guard();
  await safeReload({ reload });
  expect(order).toEqual(["confirm", "flush", "reload"]);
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
  expect(order.at(-1)).toBe("reload");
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
  expect(order.at(-1)).toBe("reload");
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
  let online = false;
  const host = { fetchIndex: async () => (online ? "<html>" : undefined), reload } as unknown as ChunkReloadHost;
  guard({ confirm: async () => false });
  await tryAgain(host);
  online = true;
  await tryAgain(host);
  expect(order).toEqual([]);
  guard();
  await tryAgain(host);
  expect(order.at(-1)).toBe("reload");
});

test("the release counts for one attempt: another handler that keeps the window open gets every warning back", async () => {
  let open = true;
  guard({ unsaved: () => open && !isLeaving() });
  const off = installUnloadGuard(window, () => (open && !isLeaving() ? 1 : 0));
  const asks = () => !dispatchEvent(new Event("beforeunload", { cancelable: true }));
  // Eine laufende Sprachnotiz: Sie meldet sich erst nach dem Start an, und der Nutzer bleibt.
  const recording = (e: globalThis.Event) => e.preventDefault();
  addEventListener("beforeunload", recording);
  try {
    expect(asks()).toBe(true);
    const done = safeReload({ reload });
    prompts.settle((await question()).id, true);
    await done;
    expect(isLeaving()).toBe(true);
    expect(asks()).toBe(true);
    removeEventListener("beforeunload", recording);
    expect(isLeaving()).toBe(false);
    expect(asks()).toBe(true);
    const again = safeReload({ reload });
    expect((await question()).text).toContain("aren’t saved yet");
    prompts.settle(prompts.current()!.id, true);
    await again;
    // Ohne den anderen stört in diesem einen Versuch niemand mehr.
    expect(asks()).toBe(false);
  } finally { open = false; removeEventListener("beforeunload", recording); off(); }
});

test("the release also ends when reloading throws or nothing happens at all", async () => {
  expect(() => leaveNow(() => { throw new Error("blocked"); })).toThrow("blocked");
  expect(isLeaving()).toBe(false);
  vi.useFakeTimers();
  leaveNow(() => undefined);
  expect(isLeaving()).toBe(true);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(isLeaving()).toBe(false);
});

test.each([
  ["is refused", async () => { throw new Error("disk full"); }],
  ["never ends", () => new Promise<never>(() => {})],
])("writing that %s asks even when nothing else looks unsaved", async (_how, flush) => {
  vi.useFakeTimers();
  guard({ flush });
  const done = safeReload({ reload });
  await vi.advanceTimersByTimeAsync(10_100);
  expect(order).not.toContain("reload");
  expect(prompts.current()?.text).toContain("aren’t saved yet");
  prompts.settle(prompts.current()!.id, false);
  await done;
  expect(order).not.toContain("reload");
});

test("the button and the automatic reload judge by the same things", async () => {
  guard();
  expect(await wouldLose()).toBe(false);
  for (const over of [{ unsaved: () => true }, { onlyHere: () => true }, { flush: async () => { throw new Error("no room"); } }]) {
    guard(over);
    expect(await wouldLose()).toBe(true);
  }
  // Erst schreiben, dann urteilen: Was eben noch unterwegs war, hält niemanden auf.
  let writing = true;
  guard({ flush: async () => { writing = false; }, unsaved: () => writing });
  expect(await wouldLose()).toBe(false);
});

/** So verdrahtet main.tsx die beiden: Die Freigabe gilt der Rückfrage des Browsers, nicht der Frage, ob etwas offen ist. */
function wired() {
  let open = true;
  guard({ unsaved: () => open });
  const off = installUnloadGuard(window, () => (open ? 1 : 0));
  return { asks: () => !dispatchEvent(new Event("beforeunload", { cancelable: true })), done: () => { open = false; off(); } };
}

test("a release that leads nowhere frees no other reload", async () => {
  const w = wired();
  try {
    leaveNow(() => undefined);
    expect(await wouldLose()).toBe(true);
    leaveNow(() => undefined);
    const next = safeReload({ reload });
    expect((await question()).text).toContain("aren’t saved yet");
    dispatchEvent(new Event("pointerdown")); // der Klick auf „Cancel“
    prompts.settle(prompts.current()!.id, false);
    await next;
    expect(order).not.toContain("reload");
    expect(w.asks()).toBe(true);
  } finally { w.done(); }
});

test.each(["pointerdown", "keydown"])("a window that is used again (%s) has stayed: the browser asks again at once", (type) => {
  const w = wired();
  try {
    leaveNow(() => undefined);
    dispatchEvent(new Event(type));
    expect(isLeaving()).toBe(false);
    expect(w.asks()).toBe(true);
  } finally { w.done(); }
});

test("the release silences only the browser's question, and only for this attempt", () => {
  const w = wired();
  try {
    leaveNow(() => undefined);
    expect(w.asks()).toBe(false);
    expect(w.asks()).toBe(true);
  } finally { w.done(); }
});
