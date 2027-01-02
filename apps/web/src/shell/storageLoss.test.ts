// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryAlertsAllowed, onlyInWindow, storageAlertKind, workspaceMark } from "./storageLoss.js";

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  workspaceMark._reset();
});
afterEach(() => vi.unstubAllGlobals());

const local = { state: "local", persistent: true } as const;
const memory = { state: "memory", persistent: false } as const;
const opened = { persistent: true, newFile: true } as const;
const shown = () => storageAlertKind(local, workspaceMark.get(), false);

describe("the workspace is missing at the start", () => {
  it("is said when there was content here, until it is dismissed, also after a reload", () => {
    workspaceMark.noteContent();
    expect(workspaceMark.noteInit(opened, false)).toBe(true);
    workspaceMark._reset();
    expect(workspaceMark.noteInit({ persistent: true }, false)).toBe(false);
    expect(shown()).toBe("missing");
    workspaceMark.noteContent();
    expect(shown()).toBe("missing");
    workspaceMark.dismiss();
    expect(shown()).toBeUndefined();
    // Lost a second time: said again.
    expect(workspaceMark.noteInit(opened, false)).toBe(true);
    expect(shown()).toBe("missing");
  });

  it("is not said on a first visit, for an emptied workspace, or with a server that has everything", () => {
    expect(workspaceMark.noteInit(opened, false)).toBe(false);
    workspaceMark.noteContent();
    expect(workspaceMark.noteInit({ persistent: true }, false)).toBe(false);
    expect(workspaceMark.noteInit(opened, true)).toBe(false);
    expect(shown()).toBeUndefined();
  });

  it("does not take a start in memory for a loss", () => {
    workspaceMark.noteContent();
    expect(workspaceMark.noteInit({ persistent: false }, false)).toBe(false);
    expect(workspaceMark.get()).toEqual({ content: true });
    expect(storageAlertKind(memory, workspaceMark.get(), false)).toBe("unopened");
  });
});

it("names why nothing is saved", () => {
  expect(storageAlertKind({ state: "starting", persistent: false }, {}, false)).toBeUndefined();
  expect(storageAlertKind(memory, {}, false)).toBe("memory");
  expect(storageAlertKind({ ...memory, detail: "Not saved on this device: disk I/O error" }, {}, false)).toBe("full");
  expect(storageAlertKind({ ...memory, storageGone: true }, { content: true }, false)).toBe("gone");
  expect(storageAlertKind({ ...memory, sync: "synced" }, {}, true)).toBeUndefined();
  expect(storageAlertKind({ state: "offline", persistent: false }, {}, true)).toBe("offline");
});

it("asks before leaving only when something would be lost", () => {
  expect(onlyInWindow("memory", { canUndo: false })).toBe(false);
  expect(onlyInWindow("memory", { canUndo: true })).toBe(true);
  expect(onlyInWindow("full", { canUndo: false, changedHere: true })).toBe(true);
  expect(onlyInWindow("missing", { canUndo: false, changedHere: true })).toBe(false);
  expect(onlyInWindow("gone", { canUndo: false })).toBe(true);
  expect(onlyInWindow("missing", { canUndo: true })).toBe(false);
  expect(onlyInWindow(undefined, { canUndo: true })).toBe(false);
});

it("stays out of automated browsers unless a test asks for it", () => {
  expect(memoryAlertsAllowed({ webdriver: true })).toBe(false);
  expect(memoryAlertsAllowed({ webdriver: true, force: true })).toBe(true);
  expect(memoryAlertsAllowed({})).toBe(true);
});
