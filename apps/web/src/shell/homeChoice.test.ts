// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, test, vi } from "vitest";
import { homeChoiceFor, startPage } from "./storage.js";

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
  startPage.set(undefined);
  startPage.set("welcome", "fallback");
  expect(startPage.get()).toBe("welcome");
  expect(startPage.withAgents()).toBeUndefined();
  startPage.set("welcome");
  expect(startPage.withAgents()).toBe("welcome");
  startPage.set(undefined);
  expect(startPage.withAgents()).toBeUndefined();
  expect(startPage.cleared()).toBe(true);
});

const memory = () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
  return saved;
};

// Elija 24.12.2026: „Home“ öffnete eine fremde Seite. Die Shell hatte ohne AI ihre eigene Besetzung über die Wahl geschrieben.
test("an automatic Home page never overwrites the page the user chose", () => {
  const saved = memory();
  startPage.set("mine");
  startPage.set("first", "fallback");
  expect(startPage.withAgents()).toBe("mine");
  expect(startPage.auto()).toBe("first");
  expect(JSON.parse(saved.get("based.startPage")!)).toBe("mine");
  // Der Workspace kennt die gewählte Seite (noch) nicht: die automatische gilt, bis sie da ist.
  const empty = { nodes: { first: {} }, trash: [] };
  expect(homeChoiceFor("mine", "first", empty)).toBe("first");
  expect(homeChoiceFor("mine", "first", { nodes: { first: {}, mine: {} }, trash: [] })).toBe("mine");
  expect(homeChoiceFor("mine", "first", { nodes: { first: {} }, trash: [{ id: "mine" }] })).toBe("mine");
  expect(homeChoiceFor("mine", "first", undefined)).toBe("mine");
  expect(homeChoiceFor(undefined, "first", empty)).toBe("first");
});

test("choosing or removing Home drops the automatic page, and older automatic entries are still read", () => {
  const saved = memory();
  startPage.set("first", "fallback");
  startPage.set(undefined);
  expect(startPage.get()).toBeUndefined();
  expect(startPage.cleared()).toBe(true);
  // Form bis 23.12.2026: die automatische Seite stand als Wahl mit Markierung.
  saved.clear();
  saved.set("based.startPage", JSON.stringify("old"));
  saved.set("based.startPage.fallback", JSON.stringify("old"));
  expect(startPage.withAgents()).toBeUndefined();
  expect(startPage.auto()).toBe("old");
  expect(startPage.get()).toBe("old");
  startPage.set("next", "fallback");
  expect(startPage.get()).toBe("next");
  expect(saved.has("based.startPage")).toBe(false);
});
