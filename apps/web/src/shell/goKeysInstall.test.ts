// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it } from "vitest";
import { installGoKeys, type GoAction } from "./goKeys.js";

let off = () => {};
afterEach(() => { off(); document.body.replaceChildren(); });

/** Ein Bereich mit fokussierter Liste, die einfache Tasten selbst nimmt (wie Eingang, Agents, Drive). */
function area() {
  const did: GoAction[] = [], list: string[] = [];
  const el = document.createElement("div");
  const field = document.createElement("input");
  el.addEventListener("keydown", (e) => { if ("xlj".includes(e.key)) { list.push(e.key); e.preventDefault(); e.stopPropagation(); } });
  document.body.append(el, field);
  off = installGoKeys(window, (a) => did.push(a));
  const press = (key: string, on: HTMLElement = el) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true }); on.dispatchEvent(e); return e; };
  return { did, list, press, field };
}

it("die Taste nach g gehört der Hülle, auch wenn die Liste sie selbst kennt", () => {
  const { did, list, press } = area();
  press("x");
  press("g"); press("x");
  press("g"); press("l");
  expect(did).toEqual([{ kind: "jump", id: "trash" }, { kind: "jump", id: "library" }]);
  expect(list).toEqual(["x"]);
});

it("ein Buchstabe ohne Ziel endet, danach gelten die Tasten der Liste wieder", () => {
  const { did, list, press } = area();
  press("g"); press("j");
  expect(list).toEqual([]);
  press("j");
  expect(list).toEqual(["j"]);
  expect(did).toEqual([]);
});

it("im Textfeld bleibt die Taste Text", () => {
  const { did, press, field } = area();
  press("g");
  expect(press("l", field).defaultPrevented).toBe(false);
  expect(did).toEqual([]);
});
