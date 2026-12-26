// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { findRanges } from "./findInPage.js";

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

it("findet über Formatierung hinweg, lässt Verborgenes aus und prüft jedes Element nur einmal", () => {
  document.body.innerHTML = '<article><div data-editable-id="a">The gar<b>den</b> club</div>'
    + '<div aria-hidden="true"><span>garden</span></div><button aria-haspopup="menu">garden</button>'
    + '<ul><li>Gärten<i> and </i><i>a garden</i></li></ul></article>';
  // jsdom rechnet kein Layout: alles gilt als sichtbar
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  const matches = vi.spyOn(Element.prototype, "matches");
  const found = findRanges(document.querySelector("article")!, "garden");
  expect(found.map((r) => r.toString())).toEqual(["garden", "garden"]);
  expect(findRanges(document.querySelector("article")!, "garten").map((r) => r.toString())).toEqual(["Gärten"]);
  // zwei Suchen, je Element höchstens „überspringen?“ und „Block?“
  expect(matches.mock.calls.length).toBeLessThanOrEqual(2 * 2 * document.querySelectorAll("*").length);
});
