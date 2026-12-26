// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { typeInto } from "./typedRest.js";

it("Vorgetipptes landet nur im Text der eigenen Seite, nicht in der Seite daneben", () => {
  document.body.innerHTML = `<div class="page"><div class="page-body"><p tabindex="0">one</p></div></div><div class="page"><div class="page-body"><p tabindex="0">two</p></div></div>`;
  const [mine, other] = [...document.querySelectorAll<HTMLElement>(".page-body")] as [HTMLElement, HTMLElement];
  const got: string[] = [];
  for (const [name, el] of [["mine", mine], ["other", other]] as const) el.addEventListener("beforeinput", (e) => got.push(`${name}:${(e as InputEvent).data}`));
  const at = (body: HTMLElement) => { const p = body.querySelector("p")!; p.focus(); getSelection()!.collapse(p.firstChild, 0); };
  at(other);
  expect(typeInto(mine, "abc")).toBe(false);
  expect(typeInto(undefined, "abc")).toBe(false);
  expect(got).toEqual([]);
  at(mine);
  expect(typeInto(mine, "abc")).toBe(true);
  expect(got).toEqual(["mine:abc"]);
});
