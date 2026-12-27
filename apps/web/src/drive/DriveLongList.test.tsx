// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Viele Dateien: nur die Zeilen im Fenster stehen im DOM, Tasten und Auswahl gelten trotzdem für alle.
import type { DriveFile, DriveSnapshot } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { DriveScreen } from "./DriveScreen.js";

vi.mock("../chat/mcp.js", () => ({ mcpRuntime: () => { const s = { connections: [] }; return { subscribe: () => () => undefined, getState: () => s }; } }));
vi.mock("./DriveSidebar.js", () => ({ DriveSidebar: () => null, StoragePicker: () => null }));
vi.mock("./DriveSources.js", () => ({ DriveSources: () => null }));
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: ({ children }: { children: unknown }) => children }));

const file = (i: number): DriveFile => ({ kind: "file", id: `f${i}`, name: `Scan ${String(i).padStart(4, "0")}.zip`, asset: { id: `h${i}`, name: "s.zip", size: 1 }, createdAt: 1, updatedAt: 1, starred: false }) as unknown as DriveFile;
let host: HTMLElement, root: Root;
const drive = vi.fn(async () => 1);
const show = (n: number) => flushSync(() => root.render(<DriveScreen client={{ drive } as unknown as StoreClient} route={{ name: "drive" }} onNavigate={() => undefined}
  state={{ ready: true, drive: { files: Array.from({ length: n }, (_, i) => file(i)), folders: [] } as unknown as DriveSnapshot } as unknown as ShellState} />));
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-drive-row]")];
const at = () => document.activeElement?.closest<HTMLElement>("[data-drive-row]")?.dataset.driveRow;
const press = (key: string, init: KeyboardEventInit = {}) => flushSync(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  drive.mockClear();
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(() => { root.unmount(); host.remove(); vi.unstubAllGlobals(); });

it("zeichnet von 2 000 Dateien nur ein Fenster und nennt trotzdem alle", () => {
  show(2000);
  expect(rows().length).toBeGreaterThan(20);
  expect(rows().length).toBeLessThan(80);
  expect(host.querySelector(".drive-table")!.getAttribute("aria-rowcount")).toBe("2001");
  expect(rows()[3]!.getAttribute("aria-rowindex")).toBe("5");
  // Feste Höhe: sonst springt WebKit beim Rollen zurück, sobald Zeilen wechseln.
  const list = () => host.querySelector<HTMLElement>(".drive-rows")!;
  expect(parseFloat(list().style.height)).toBeGreaterThanOrEqual(2000 * 40);
  show(60);
  expect(rows()).toHaveLength(60);
  expect(list().style.height).toBe("");
});

it("End, Home, J und K erreichen jede Zeile; der Fokus geht nicht verloren", () => {
  show(2000);
  rows()[0]!.querySelector<HTMLElement>("a.drive-open")!.focus();
  press("End");
  expect(at()).toBe("f1999");
  press("k");
  expect(at()).toBe("f1998");
  press("j"); press("j");
  expect(at()).toBe("f1999");
  press("Home");
  expect(at()).toBe("f0");
});

it("⌘A und Löschen gelten auch für die Zeilen, die nicht dastehen", async () => {
  show(2000);
  rows()[0]!.querySelector<HTMLElement>("a.drive-open")!.focus();
  press("a", { metaKey: true });
  expect(host.querySelector(".drive-selection-count")!.textContent).toBe("2000 selected");
  press("Delete");
  await vi.waitFor(() => expect(drive).toHaveBeenCalledWith({ op: "trash", ids: Array.from({ length: 2000 }, (_, i) => `f${i}`) }));
});
