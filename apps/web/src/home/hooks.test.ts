// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { doneItems } from "./hooks.js";
import { worksWithoutModel } from "../chat/commands.js";

it("C01: „Done“ in zwei Fenstern: keins überschreibt das andere", () => {
  const key = "based.home.done";
  doneItems.add("a");
  // das andere Fenster
  localStorage.setItem(key, JSON.stringify(["a", "b"]));
  doneItems.add("c");
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(["a", "b", "c"]);
  localStorage.setItem(key, JSON.stringify(["d"]));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  expect([...doneItems.get()]).toEqual(["d"]);
});

it("C03-5: Befehle ohne Modell gehen auch, wenn keins eingerichtet ist", () => {
  expect(worksWithoutModel("/new")).toBe(true);
  expect(worksWithoutModel("/compact")).toBe(false);
  expect(worksWithoutModel("hello")).toBe(false);
});
