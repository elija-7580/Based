// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { StatusInfo } from "../worker/protocol.js";

const who = vi.hoisted(() => ({ guest: false }));
vi.mock("./guest.js", () => ({ isGuest: () => who.guest }));
const { StorageAlert } = await import("./StorageAlert.js");
const { workspaceMark } = await import("./storageLoss.js");
const { installSafeReload } = await import("./safeReload.js");

const local: StatusInfo = { state: "local", persistent: true, canUndo: false, canRedo: false };
const memory: StatusInfo = { ...local, state: "memory", persistent: false };
function shown(status: StatusInfo): HTMLElement | null {
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() => root.render(<StorageAlert client={{} as never} status={status} onNavigate={() => {}} onImport={() => {}} />));
  return host.querySelector("[data-testid=storage-alert]");
}
beforeEach(() => { localStorage.clear(); workspaceMark._reset(); who.guest = false; });

it("a guest never sees it: a guest's workspace always lives in memory and on the server", () => {
  workspaceMark.noteContent();
  workspaceMark.noteInit({ persistent: true, newFile: true }, false);
  expect(shown(local)?.dataset.kind).toBe("missing");
  who.guest = true;
  expect(shown(local)).toBeNull();
  expect(shown(memory)).toBeNull();
});

it("a device signed out of its server keeps its copy, so nothing is missing", () => {
  workspaceMark.noteContent();
  workspaceMark.noteInit({ persistent: true }, false);
  expect(shown(local)).toBeNull();
});

it("offers to export what was written, and to reload where room was missing", () => {
  const labels = (s: StatusInfo) => [...shown(s)!.querySelectorAll("button")].map((b) => b.textContent?.trim());
  expect(labels(memory)).toEqual(["Export…"]);
  expect(labels({ ...memory, detail: "database or disk is full" })).toEqual(["Reload"]);
  expect(labels({ ...memory, detail: "database or disk is full", canUndo: true })).toEqual(["Export…", "Reload"]);
});

it("Reload settles what is open first, and reloads without asking when nothing is (#978)", async () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });
  try {
    let stay = true;
    installSafeReload({ confirm: async () => !stay, flush: async () => undefined, onlyHere: () => false, unsaved: () => false, leave: () => undefined });
    const button = [...shown({ ...memory, detail: "database or disk is full" })!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Reload")!;
    button.click();
    await vi.waitFor(() => expect(button.getAttribute("aria-busy")).not.toBe("true"));
    expect(reload).not.toHaveBeenCalled();
    stay = false;
    await vi.waitFor(() => { button.click(); expect(reload).toHaveBeenCalledOnce(); });
  } finally { vi.unstubAllGlobals(); }
});
