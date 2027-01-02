// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Eine Eingabemethode (Japanisch, Chinesisch, Tottasten) schreibt noch, während der Worker den ersten Teil ablehnt (#1011).
import type { WorkspaceStore } from "@based/core";
import { afterEach, expect, it } from "vitest";
import { all, copies, named, onPage, setup, put, cells, stopHosts, unnamed } from "./windowsHarness.js";

afterEach(() => { stopHosts(); document.body.replaceChildren(); });

const field = () => document.body.appendChild(document.createElement("textarea"));
const composition = (on: Element, type: "start" | "end") => on.dispatchEvent(new Event(`composition${type}`, { bubbles: true }));
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Länger als der Abstand, in dem das Fenster nachsieht, ob die Eingabe fertig ist. */
const LOOKED_AGAIN_MS = 130;

it("das Fenster wartet bis zum Ende der Eingabe: Der ganze Text liegt auf der Seite, nichts davon steht im fremden", async () => {
  const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], input = field();
  f0.setText("TEXT", "other words");
  f1.setText("TEXT", "に");
  composition(input, "start");
  await t.settle();
  await pause(LOOKED_AGAIN_MS);
  // Bekäme der Absatz jetzt den fremden Text, schriebe die Eingabemethode mitten hinein.
  expect([f1.blocks.get("TEXT")?.text, t.notices]).toEqual(["に", []]);
  f1.setText("TEXT", "日本");
  composition(input, "end");
  await pause(LOOKED_AGAIN_MS);
  await t.settle();
  expect([t.worker, f0, f1].map((s) => s.blocks.get("TEXT")?.text)).toEqual(all(3, "other words"));
  expect([copies(t.worker), named(t), unnamed(t), t.notices.length]).toEqual([[["日本"]], ["日本"], [], 1]);
});

it("endet die Eingabe ohne weiteren Text, entscheidet das Fenster danach", async () => {
  const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], input = field();
  f0.setText("TEXT", "other words");
  f1.setText("TEXT", "に");
  composition(input, "start");
  await t.settle();
  composition(input, "end");
  await pause(LOOKED_AGAIN_MS);
  await t.settle();
  expect([f1.blocks.get("TEXT")?.text, named(t)]).toEqual(["other words", ["に"]]);
});

it("verschwindet das Feld mitten in der Eingabe, wartet niemand auf ihr Ende", async () => {
  const t = await setup(2), row = t.parents[0]!, input = field();
  t.stores.forEach((s, i) => put(s, row, "S", i + 5));
  composition(input, "start");
  input.remove();
  await t.settle();
  expect([t.worker, ...t.stores].map((s) => cells(s, row, "S"))).toEqual(all(3, [5]));
  expect(named(t)).toEqual(["Amount: 6"]);
});

it.each([
  ["das Feld verliert den Fokus", (input: Element) => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))],
  ["die Eingabe geht in einem anderen Feld weiter", () => { const other = field(); composition(other, "start"); composition(other, "end"); }],
  ["die Seite geht in den Hintergrund", () => window.dispatchEvent(new Event("pagehide"))],
] as const)("meldet die Eingabemethode ihr Ende nie (%s), entscheidet das Fenster trotzdem", async (_, leave) => {
  const t = await onPage(2), [f0, f1] = t.stores as [WorkspaceStore, WorkspaceStore], input = field();
  f0.setText("TEXT", "other words");
  f1.setText("TEXT", "に");
  composition(input, "start");
  await t.settle();
  await pause(LOOKED_AGAIN_MS);
  expect([t.notices, t.undecided()]).toEqual([[], ["1/block:TEXT"]]);
  leave(input);
  await pause(LOOKED_AGAIN_MS);
  await t.settle();
  expect(input.isConnected).toBe(true);
  expect([t.worker, f0, f1].map((s) => s.blocks.get("TEXT")?.text)).toEqual(all(3, "other words"));
  expect([named(t), unnamed(t), t.undecided()]).toEqual([["に"], [], []]);
});
