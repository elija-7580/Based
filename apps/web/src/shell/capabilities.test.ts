// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { OBJECT_TYPES } from "@based/core";
import { expect, test, vi } from "vitest";
import { capabilities, registerCapabilities } from "./capabilities.js";
import { objectMenu } from "./objects.js";

test("every routed kind has actions independent of the invoking element", () => {
  const show = vi.fn();
  const off = registerCapabilities(show);
  const ctx = { open: vi.fn(), copy: vi.fn() };
  try {
    for (const type of OBJECT_TYPES) {
      const cap = capabilities.get(type)!;
      expect(cap.route("a")).toBeDefined();
      const ref = { type, id: "a" };
      const menus = ["contextmenu", "Shift+F10", "QuickFind"].map(origin =>
        objectMenu(ref, { title: origin } as HTMLElement, ctx).flatMap(a => "label" in a ? [a] : []));
      const labels = menus.map(menu => menu.map(a => a.label));
      expect(labels[0]).toEqual(labels[1]);
      expect(labels[0]).toEqual(labels[2]);
      expect(labels[0]).toContain("Copy Markdown link");
      show.mockClear();
      menus[0]!.find(a => a.label === "Connected…")?.run();
      expect(show.mock.calls.length).toBe(cap.connected ? 1 : 0);
    }
  } finally { off(); }
});
