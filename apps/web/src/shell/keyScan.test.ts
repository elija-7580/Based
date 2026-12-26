// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installActionKeys } from "./actionKeys.js";
import { installArrowNav } from "./arrowNav.js";
import { installGoKeys, type GoAction } from "./goKeys.js";

const off: (() => void)[] = [];
const run = vi.fn<(a: GoAction) => void>();
const press = (key: string, more: KeyboardEventInit = {}) =>
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...more }));

beforeEach(() => {
  run.mockClear();
  off.push(installArrowNav(window), installActionKeys(window), installGoKeys(window, run));
});
afterEach(() => { for (const f of off.splice(0)) f(); document.body.replaceChildren(); vi.restoreAllMocks(); });

it("beim Schreiben durchsucht kein Tastenhörer der Hülle das ganze Dokument", () => {
  document.body.innerHTML = "<main><textarea></textarea></main>";
  document.querySelector("textarea")!.focus();
  const one = vi.spyOn(Document.prototype, "querySelector"), all = vi.spyOn(Document.prototype, "querySelectorAll");
  for (const key of ["h", "g", "c", "/", " ", "Enter", "ArrowDown", "Backspace"]) press(key);
  press("Control", { ctrlKey: true });
  press("k", { ctrlKey: true });
  expect(one).not.toHaveBeenCalled();
  expect(all).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("außerhalb eines Textfelds gelten die Tasten weiter, hinter einem Dialog nicht", () => {
  document.body.innerHTML = "<main><button>Row</button></main>";
  document.querySelector("button")!.focus();
  press("c");
  expect(run).toHaveBeenLastCalledWith({ kind: "create" });
  run.mockClear();
  document.body.insertAdjacentHTML("beforeend", '<div role="dialog" aria-modal="true"></div>');
  press("c");
  expect(run).not.toHaveBeenCalled();
});
