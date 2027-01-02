// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Zwei Fenster, eine Liste: Vor dem Ändern zählt, was wirklich gespeichert ist, nicht was dieses Fenster zuletzt gelesen hat.
import { afterEach, describe, expect, it, vi } from "vitest";
import { projectHomePins } from "./storage.js";

const KEY = "based.projects.pins";

describe("device settings shared by several windows", () => {
  afterEach(() => { vi.restoreAllMocks(); projectHomePins.set([]); localStorage.clear(); });

  it("reads what another window wrote before its storage event arrives, and tells the screen", () => {
    projectHomePins.set(["a"]);
    const changed = vi.fn();
    const stop = projectHomePins.subscribe(changed);
    try {
      expect(projectHomePins.latest()).toEqual(["a"]);
      expect(changed).not.toHaveBeenCalled();
      localStorage.setItem(KEY, JSON.stringify(["a", "b"]));
      expect(projectHomePins.get()).toEqual(["a"]);
      expect(projectHomePins.latest()).toEqual(["a", "b"]);
      expect(projectHomePins.get()).toEqual(["a", "b"]);
      expect(changed).toHaveBeenCalledOnce();
    } finally { stop(); }
  });

  it("falls back when another window wrote something unreadable", () => {
    projectHomePins.set(["a"]);
    localStorage.setItem(KEY, JSON.stringify({ a: true }));
    expect(projectHomePins.latest()).toEqual([]);
  });

  it("keeps a value for this session when the storage is full", () => {
    projectHomePins.set(["a"]);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    projectHomePins.set(["a", "b"]);
    expect(projectHomePins.latest()).toEqual(["a", "b"]);
  });
});
