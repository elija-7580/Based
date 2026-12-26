// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { BasedSwitcher } from "@based/ui/astryx";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { holdTouchRule } from "./touchRule.js";

/** Stylesheets mit der `touch-action`-Regel: `<style>` (jsdom) und zugewiesene (Browser). */
const text = (sheet: CSSStyleSheet) => sheet.ownerNode?.textContent ?? [...sheet.cssRules].map((r) => r.cssText).join("");
const sheets = () => [...document.styleSheets, ...(document.adoptedStyleSheets ?? [])].filter((s) => text(s).includes("data-astryx-touch-action"));

test("ein Umschalter kommt und geht, ohne dass ein Stylesheet dazukommt, sich ändert oder verschwindet", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const release = holdTouchRule();
  try {
    const before = sheets(), rules = before.map(text);
    expect(before).toHaveLength(1);
    const same = () => { const now = sheets(); expect(now).toHaveLength(1); expect(now[0]).toBe(before[0]); expect(now.map(text)).toEqual(rules); };
    flushSync(() => root.render(<BasedSwitcher label="View" value="a" onChange={() => undefined} items={[{ id: "a", label: "A" }, { id: "b", label: "B" }]} />));
    expect(host.querySelector("[data-astryx-touch-action]")).not.toBeNull();
    same();
    flushSync(() => root.render(null));
    await new Promise((r) => setTimeout(r, 50));
    same();
  } finally { release(); root.unmount(); host.remove(); }
  expect(sheets()).toEqual([]);
});

test("Chromium bekommt die Regel nicht: es verlöre dadurch beim Start die geladenen Schriften", () => {
  const vendor = vi.spyOn(navigator, "vendor", "get").mockReturnValue("Google Inc.");
  const release = holdTouchRule();
  try { expect(sheets()).toEqual([]); } finally { release(); vendor.mockRestore(); }
});
