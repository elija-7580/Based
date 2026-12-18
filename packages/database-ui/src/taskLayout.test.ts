// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { taskLayoutSource } from "./DatabaseView.js";

it("Eine entfernte Spaltenänderung hat Vorrang vor der lokalen Vorgabe", () => {
  const view = { name: "All tasks", updatedAt: 1, stamp: { node: "B", millis: 1, counter: 0 } };
  expect(taskLayoutSource(view, 1, "A")).toBe("factory");
  const edited = { ...view, updatedAt: 2 };
  expect(taskLayoutSource(edited, 1, "A")).toBe("remote");
  expect(taskLayoutSource({ ...edited, name: "Plan" }, 1, "B")).toBe("local");
});
