// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { ShellState } from "../worker/client.js";
import { HomePlain, missingHomeAction } from "./HomePlain.js";

test("a missing Home waits for first sync and never attempts a write on a read-only device", () => {
  expect(missingHomeAction("starting", false)).toBe("wait");
  expect(missingHomeAction("syncing", false)).toBe("wait");
  expect(missingHomeAction("synced", false)).toBe("create");
  expect(missingHomeAction("synced", true)).toBe("choose");
  for (const status of ["error", "offline", "readonly"] as const) {
    expect(missingHomeAction(status, false)).toBe("choose");
  }
});

function home(status: string, pages: boolean) {
  const state = {
    ready: true, status: { state: status }, titles: new Map([["plan", "Garden plan"]]),
    outline: { nodes: { old: { kind: "page" }, row: { kind: "row" }, ...(pages ? { plan: { kind: "page" } } : {}) }, trash: [{ id: "old" }] },
  } as unknown as ShellState;
  const create = vi.fn(), search = vi.fn();
  const view = mountView(<HomePlain state={state} onNewPage={create} onQuickFind={search} />);
  return { ...view, create, search };
}

test("an empty read-only Home explains the state, offers search and cannot start a write", () => {
  const view = home("readonly", false);
  try {
    expect(view.host.textContent).toContain("read-only");
    expect(view.maybeButton("Choose a page…")).toBeUndefined();
    expect(view.maybeButton("New page")).toBeUndefined();
    view.press(/^Search/);
    expect(view.search).toHaveBeenCalledOnce();
    expect(view.create).not.toHaveBeenCalled();
  } finally { view.close(); }
});

test("in a read-only workspace the local choice of an existing Home page remains available", () => {
  const view = home("readonly", true);
  try {
    expect(view.maybeButton("Choose a page…")?.disabled).toBe(false);
    expect(view.maybeButton("New page")).toBeUndefined();
  } finally { view.close(); }
});

test("a trashed page and a row do not send an offline user to an empty picker", () => {
  const view = home("offline", false);
  try {
    expect(view.maybeButton("Choose a page…")).toBeUndefined();
    expect(view.maybeButton("New page")?.disabled).toBe(false);
    view.press("New page");
    expect(view.create).toHaveBeenCalledOnce();
  } finally { view.close(); }
});
