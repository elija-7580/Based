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

test("a hash transition recovers focus lost after commit in the active pane, without overriding explicit focus", async () => {
  const main = document.createElement("main");
  const left = document.createElement("div");
  const right = document.createElement("div");
  const field = document.createElement("input");
  left.className = right.className = "panel";
  left.dataset.pane = "left";
  right.dataset.pane = "right";
  right.dataset.active = "";
  right.append(field);
  main.append(left, right);
  document.body.append(main);
  const off = installArrowNav(window);
  try {
    field.focus();
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    field.blur();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(right);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    field.focus();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(field);
  } finally { off(); main.remove(); }
});
