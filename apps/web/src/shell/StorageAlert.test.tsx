// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { StatusInfo } from "../worker/protocol.js";
import { settle } from "./testDom.js";

const who = vi.hoisted(() => ({ guest: false }));
vi.mock("./guest.js", () => ({ isGuest: () => who.guest }));
vi.mock("./download.js", () => ({ download: () => undefined }));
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
  expect(labels({ ...memory, detail: "database or disk is full", changedHere: true })).toEqual(["Export…", "Reload"]);
});

it("Reload settles what is open first, and reloads without asking when nothing is (#978)", async () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });
  try {
    let stay = true;
    const confirm = vi.fn(async () => !stay);
    installSafeReload({ confirm, flush: async () => undefined, onlyHere: () => false, unsaved: () => false });
    const button = [...shown({ ...memory, detail: "database or disk is full" })!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Reload")!;
    button.click();
    await settle();
    expect(confirm).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    stay = false;
    button.click();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  } finally { vi.unstubAllGlobals(); }
});

it("Export… rescues everything: the archive is chosen, the only format Based can read back in full", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const exportWorkspace = vi.fn(async () => ({ name: "Workspace.based.zip", bytes: new Uint8Array(), mime: "application/zip", summary: "Done" }));
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    flushSync(() => root.render(<StorageAlert client={{ exportWorkspace } as never} status={memory} onNavigate={() => {}} onImport={() => {}} />));
    const press = (label: string) => flushSync(() => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!.click());
    press("Export…");
    await vi.waitFor(() => expect(document.querySelector("[role=radio][aria-checked=true]")?.textContent).toContain("Based archive"));
    press("Export");
    await vi.waitFor(() => expect(exportWorkspace).toHaveBeenCalledWith("archive", undefined));
  } finally { flushSync(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
