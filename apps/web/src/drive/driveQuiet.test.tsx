// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Drive sagt nur, was fehlt oder abweicht: keine Zähler im Normalfall, keine Werkzeuge ohne Dateien.
import type { DriveFile, DriveSnapshot } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { DriveScreen } from "./DriveScreen.js";

vi.mock("../chat/mcp.js", () => ({ mcpRuntime: () => { const s = { connections: [] }; return { subscribe: () => () => undefined, getState: () => s, googleDrive: () => undefined }; } }));
vi.mock("../shell/areaSidebar.js", async (original) => ({ ...await original<object>(), useAreaSidebarShown: () => true }));
vi.mock("./DriveSidebar.js", () => ({ DriveSidebar: () => null, StoragePicker: () => null }));
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: ({ children, count, main }: { children: unknown; count: unknown; main?: { label: string } }) => [count, main ? "Header: " + main.label : null, children] }));

const file = (id: string): DriveFile => ({ kind: "file", id, name: `${id}.txt`, asset: { id: `h-${id}`, name: `${id}.txt`, size: 1 }, createdAt: 1, updatedAt: 1, starred: false }) as unknown as DriveFile;
let view: ReturnType<typeof mountView>;
const show = (...ids: string[]) => { view = mountView(<DriveScreen client={{} as StoreClient} route={{ name: "drive" }} onNavigate={() => undefined}
  state={{ ready: true, drive: { files: ids.map(file), folders: [] } as unknown as DriveSnapshot } as unknown as ShellState} />); };
const count = () => view.host.querySelector("[role=status]");

beforeEach(() => { localStorage.clear(); vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => { view.close(); vi.unstubAllGlobals(); });

it("ein leerer Drive: Titel und ein kurzer Satz, keine Suche, kein „0 items“", async () => {
  show();
  await vi.waitFor(() => expect(view.host.textContent).toContain("No files yet"));
  expect(view.host.textContent).not.toMatch(/Your Drive is ready|0 items|My Drive holds/);
  expect(view.host.querySelector(".drive-search")).toBeNull();
});

it("„Upload files“ steht im leeren Drive nur in der Mitte, mit Dateien nur im Kopf; N öffnet beide Male die Auswahl", async () => {
  show();
  await vi.waitFor(() => expect(view.maybeButton(/^Upload files/)).toBeTruthy());
  expect(view.host.textContent).not.toContain("Header: Upload files");
  const picked = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
  view.key(document.body, { key: "n" });
  expect(picked).toHaveBeenCalledOnce();
  picked.mockRestore();
  view.close();
  show("alpha");
  await vi.waitFor(() => expect(view.host.textContent).toContain("Header: Upload files"));
  expect(view.maybeButton(/^Upload files/)).toBeUndefined();
});

it("die Anzahl ist nur für Vorleser da, bis gefiltert wird", async () => {
  show("alpha", "beta");
  await vi.waitFor(() => expect(view.host.querySelectorAll("[data-drive-row]")).toHaveLength(2));
  expect(count()?.classList.contains("sr-only")).toBe(true);
  const search = view.host.querySelector<HTMLInputElement>(".drive-search input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "alpha");
  search.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(count()?.textContent).toBe("1 item"));
  expect(count()?.classList.contains("sr-only")).toBe(false);
});
