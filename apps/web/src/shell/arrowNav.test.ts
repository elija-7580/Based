// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { installArrowNav } from "./arrowNav.js";

test("removing a nested picker restores the opener, without stealing an explicit focus", async () => {
  const root = document.createElement("section");
  root.setAttribute("role", "dialog");
  const opener = document.createElement("button");
  const field = document.createElement("input");
  const other = document.createElement("input");
  document.body.append(root);
  root.append(opener, field, other);
  const rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  const off = installArrowNav(window);
  try {
    opener.focus();
    field.focus();
    field.remove();
    await new Promise(requestAnimationFrame);
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
    other.focus();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(other);
  } finally { off(); rects.mockRestore(); root.remove(); }
});
