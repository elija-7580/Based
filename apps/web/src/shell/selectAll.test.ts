// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// ⌘A in der geteilten Ansicht gilt der Hälfte, in der man arbeitet (Prüfung 26.12.2026): vorher wählte es links alles aus.
import { afterEach, expect, it } from "vitest";
import { installSelectAll, SELECT_ALL_BLOCKS } from "./selectAll.js";

const half = (name: string, editor = true, active = false) => `<section class="panel" id="${name}" ${active ? "data-active" : ""}><div class="page-head"><textarea>${name}</textarea></div>
  <div class="page-body">${editor ? "<div data-testid='block-editor'></div>" : ""}<p class="empty"></p></div></section>`;
let off = () => {};
afterEach(() => { off(); document.body.innerHTML = ""; });

function press(html: string, at: string) {
  document.body.innerHTML = html;
  const got: string[] = [];
  document.querySelectorAll("[data-testid='block-editor']").forEach((e) => e.addEventListener(SELECT_ALL_BLOCKS, () => got.push(e.closest(".panel")!.id)));
  off();
  off = installSelectAll(window);
  const el = at ? document.querySelector<HTMLElement>(at)! : document.body;
  if (el instanceof HTMLTextAreaElement) el.select();
  el.dispatchEvent(new KeyboardEvent("keydown", { key: "a", metaKey: true, bubbles: true, cancelable: true }));
  return got;
}

it("wählt die Blöcke der Hälfte, in der die Taste kam", () => {
  expect(press(half("left") + half("right"), "#right textarea")).toEqual(["right"]);
  expect(press(half("left") + half("right"), "#right .empty")).toEqual(["right"]);
  expect(press(half("left") + half("right", true, true), "")).toEqual(["right"]);
});
it("steht dort keine Seite, bleibt die andere unberührt", () => {
  expect(press(half("left") + half("calendar", false, true), "#calendar .empty")).toEqual([]);
  expect(press(half("left") + half("calendar", false, true), "")).toEqual([]);
});
it("eine einzelne Seite wie bisher", () => {
  expect(press(half("left"), "")).toEqual(["left"]);
});
