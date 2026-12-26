// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Verlassene leere Seiten: weggeräumt, beim Zurückkommen geholt; eine Seite, die es in diesem Workspace nicht gibt, rührt nichts an.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import type { Route } from "./router.js";
import { LEAVE_MS, noteNewPage, watchNewPages } from "./untouchedPages.js";

beforeEach(() => { vi.useFakeTimers(); sessionStorage.clear(); });
afterEach(() => vi.useRealTimers());

function setup(here: readonly string[]) {
  let tabs: { route: Route }[] = [];
  const subs = new Set<() => void>(), sent: string[] = [];
  const command = async (c: { op: string; id?: string }) => { sent.push(`${c.op} ${c.id}`); return here.includes(c.id!); };
  const off = watchNewPages({ command, settled: async () => undefined } as unknown as StoreClient, { subscribe: (f) => { subs.add(f); return () => subs.delete(f); }, get tabs() { return tabs; } });
  const go = async (route: Route) => { tabs = [{ route }]; subs.forEach((f) => f()); await vi.advanceTimersByTimeAsync(LEAVE_MS + 10); };
  return { go, sent, off };
}

it("weggehen räumt auf, zurückkommen holt sie nur, solange sie leer ist", async () => {
  const w = setup(["a"]);
  noteNewPage("a");
  await w.go({ name: "page", id: "a" });
  await w.go({ name: "home" });
  await w.go({ name: "page", id: "a" });
  expect(w.sent).toEqual(["trashUntouched a", "restoreUntouched a"]);
  w.off();
});

it("anderer Workspace im selben Tab: die fremde Kennung wird einmal gefragt und dann vergessen", async () => {
  noteNewPage("elsewhere");
  const w = setup([]);
  await w.go({ name: "home" });
  await w.go({ name: "page", id: "elsewhere" });
  await w.go({ name: "home" });
  expect(w.sent).toEqual(["trashUntouched elsewhere"]);
  w.off();
});
