// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { afterTap, tapFirst } from "../../scripts/tap-first.js";

const run = (selectors: string[], ...decls: [string, string][]) => {
  const rule = { selectors, nodes: decls.map(([prop, value]) => ({ type: "decl", prop, value })) };
  tapFirst().Once({ walkRules: (each) => each(rule) });
  return rule.selectors;
};

describe("Was das Überfahren zeigt, wartet am Finger auf den Klick", () => {
  it("nimmt nur die Teile mit Zeiger", () => {
    expect(run([".row:hover .tools", ".row:focus-within .tools"], ["display", "inline-flex"]))
      .toEqual([":where(:root:not([data-finger])) .row:hover .tools", ".row:focus-within .tools"]);
    expect(run([".row[data-hot] .open"], ["opacity", "1"])[0]).toContain("data-finger");
  });
  it("lässt Farben und Verschwindendes, wie sie sind", () => {
    expect(run([".row:hover"], ["background", "red"])).toEqual([".row:hover"]);
    expect(run([".row:hover .icon"], ["opacity", "0"])).toEqual([".row:hover .icon"]);
    expect(run([".row:not(:hover) .icon"], ["opacity", "1"])).toEqual([".row:not(:hover) .icon"]);
  });
  it("hängt sich an die Wurzel, wenn die Regel dort beginnt", () => {
    expect(afterTap(":root[data-show-keys] .a:hover .b")).toBe(":root:where(:not([data-finger]))[data-show-keys] .a:hover .b");
  });
});
