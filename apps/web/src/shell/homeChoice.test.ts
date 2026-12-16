// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, test, vi } from "vitest";
import { startPage } from "./storage.js";

afterEach(() => vi.unstubAllGlobals());

test("enabling agents skips auto-selected pages but respects explicit choices, including older ones", () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
  localStorage.setItem("based.startPage", JSON.stringify("old"));
  expect(startPage.withAgents()).toBe("old");
  startPage.set("welcome", "fallback");
  expect(startPage.get()).toBe("welcome");
  expect(startPage.withAgents()).toBeUndefined();
  startPage.set("welcome");
  expect(startPage.withAgents()).toBe("welcome");
  startPage.set(undefined);
  expect(startPage.withAgents()).toBeUndefined();
  expect(startPage.cleared()).toBe(true);
});
