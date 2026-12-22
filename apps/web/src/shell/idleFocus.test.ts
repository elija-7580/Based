// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it } from "vitest";
import { areaKeysApply, idleFocus } from "./idleFocus.js";

afterEach(() => document.body.replaceChildren());

const mount = (html: string) => {
  document.body.innerHTML = html;
  return (sel: string) => document.querySelector<HTMLElement>(sel)!;
};

it("Bereichstasten gelten auf body, der Hälfte, Knöpfen, der eigenen Liste und in der Leiste", () => {
  const q = mount(`<nav><button id="nav">Home</button></nav>
    <main><div class="panel" tabindex="-1"><header><button id="more">More</button></header>
      <div role="listbox" data-list-keys="open" id="list" tabindex="0"></div>
      <section><h2 id="title" tabindex="-1">Run</h2><button id="deny">Deny</button><input type="checkbox" id="box"></section></div></main>`);
  expect(idleFocus(q(".panel"))).toBe(true);
  for (const el of [null, document.body, q(".panel"), q("#nav"), q("#more"), q("#list"), q("#title"), q("#deny"), q("#box")]) expect(areaKeysApply(el)).toBe(true);
});

it("… aber nie beim Schreiben und nie in Menü, Dialog, Raster, Editor oder einer fremden Auswahlliste", () => {
  const q = mount(`<textarea id="ask"></textarea><input id="field"><div id="rich" contenteditable="true"></div><select id="sel"></select>
    <div role="menu"><button id="item" role="menuitem">Allow</button></div>
    <div role="dialog"><button id="ok">Done</button></div>
    <div role="grid"><div id="cell" tabindex="0"></div></div>
    <div role="listbox"><div id="option" role="option" tabindex="0"></div></div>
    <div data-testid="block-editor"><p id="block" tabindex="0"></p></div>`);
  // jsdom kennt isContentEditable nicht; der Browser setzt es aus dem Attribut
  Object.defineProperty(q("#rich"), "isContentEditable", { value: true });
  for (const id of ["ask", "field", "rich", "sel", "item", "ok", "cell", "option", "block"]) expect(areaKeysApply(q("#" + id)), id).toBe(false);
});
