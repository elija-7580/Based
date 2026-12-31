// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { doneItems } from "./doneItems.js";
import { worksWithoutModel } from "../chat/commands.js";

const key = "based.home.done";
beforeEach(() => {
  // Flush any in-memory operations from a preceding test, then start with neither window hiding anything.
  doneItems.remove("fixture");
  localStorage.removeItem(key);
  window.dispatchEvent(new StorageEvent("storage", { key }));
});
afterEach(() => { vi.restoreAllMocks(); });

it("C01: „Done“ in zwei Fenstern: keins überschreibt das andere", () => {
  doneItems.add("a");
  // das andere Fenster
  localStorage.setItem(key, JSON.stringify(["a", "b"]));
  doneItems.add("c");
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(["a", "b", "c"]);
  localStorage.setItem(key, JSON.stringify(["d"]));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  expect([...doneItems.get()]).toEqual(["d"]);
});

it("does not resurrect a question restored in another window before its storage event arrives", () => {
  doneItems.add("question:a");
  // The other window restores a, then hides b. Its storage event is still queued.
  localStorage.setItem(key, JSON.stringify(["question:b"]));
  doneItems.add("question:c");
  expect([...doneItems.get()]).toEqual(["question:b", "question:c"]);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(["question:b", "question:c"]);
});

it("undo only restores the chosen question when storage cannot be read", () => {
  localStorage.setItem(key, JSON.stringify(["question:remote"]));
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("Denied", "SecurityError"); });
  doneItems.add("question:a");
  doneItems.add("question:b");
  doneItems.remove("question:b");
  expect([...doneItems.get()]).toEqual(["question:a"]);
  read.mockRestore();
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(["question:remote"]);
});

it("preserves session-only hides and restores while storage writes fail, including changes in the other window", () => {
  doneItems.add("question:a");
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
  doneItems.add("question:b");
  doneItems.add("question:c");
  doneItems.remove("question:c");
  doneItems.remove("question:a");
  expect([...doneItems.get()]).toEqual(["question:b"]);
  write.mockRestore();
  // Storage is available again: the other window hid d, and still has the stale a.
  localStorage.setItem(key, JSON.stringify(["question:a", "question:d"]));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  expect([...doneItems.get()]).toEqual(["question:d", "question:b"]);
  doneItems.add("question:e");
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(["question:d", "question:b", "question:e"]);
});

it.each(["{broken", "{}"])("replaces corrupted readable storage (%s)", (raw) => {
  localStorage.setItem(key, raw);
  doneItems.add("question:a");
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(["question:a"]);
});

it("retains only the last 300 hidden keys even after session-only writes recover", () => {
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
  for (let i = 0; i < 305; i++) doneItems.add(`question:${i}`);
  expect(doneItems.get().size).toBe(300);
  expect(doneItems.get().has("question:4")).toBe(false);
  expect(doneItems.get().has("question:5")).toBe(true);
  write.mockRestore();
  doneItems.add("question:305");
  expect([...doneItems.get()]).toEqual(Array.from({ length: 300 }, (_, i) => `question:${i + 6}`));
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([...doneItems.get()]);
});

it("C03-5: Befehle ohne Modell gehen auch, wenn keins eingerichtet ist", () => {
  expect(worksWithoutModel("/new")).toBe(true);
  expect(worksWithoutModel("/compact")).toBe(false);
  expect(worksWithoutModel("hello")).toBe(false);
});
