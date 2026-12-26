// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// „Empty Trash“ im Drive löscht genau das, was die Frage genannt hat, und ist nicht da, solange gefiltert ist.
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import type { DriveFile, DriveSnapshot } from "@based/core";
import type { ShellState, StoreClient } from "../worker/client.js";
import { DriveScreen } from "./DriveScreen.js";

vi.mock("../chat/mcp.js", () => ({ mcpRuntime: () => { const s = { connections: [] }; return { subscribe: () => () => undefined, getState: () => s }; } }));
vi.mock("./DriveSidebar.js", () => ({ DriveSidebar: () => null, StoragePicker: () => null }));
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: ({ children }: { children: unknown }) => children }));

const file = (id: string): DriveFile => ({ kind: "file", id, name: `${id}.txt`, asset: { id: `h-${id}`, name: `${id}.txt`, size: 1 }, createdAt: 1, modifiedAt: 1, trashedAt: 2, starred: false }) as unknown as DriveFile;

it("leert nur die bestätigten Dateien und bietet das Leeren gefiltert nicht an", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const proto = HTMLDialogElement.prototype;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  localStorage.clear();
  const drive = vi.fn(async () => 1);
  const client = { drive } as unknown as StoreClient;
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const show = (...ids: string[]) => flushSync(() => root.render(<DriveScreen client={client} route={{ name: "drive", view: "trash" }} onNavigate={() => undefined}
    state={{ ready: true, drive: { files: ids.map(file), folders: [] } as unknown as DriveSnapshot } as unknown as ShellState} />));
  const buttons = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label);
  show("alpha", "beta");
  await vi.waitFor(() => expect(buttons("Empty Trash").length).toBeGreaterThan(0));

  const search = host.querySelector<HTMLInputElement>(".drive-search input")!;
  const type = (v: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, v);
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  type("alpha");
  await vi.waitFor(() => expect(host.querySelectorAll("[data-drive-row]").length).toBe(1));
  expect(buttons("Empty Trash")).toHaveLength(0);
  type("");
  await vi.waitFor(() => expect(buttons("Empty Trash").length).toBeGreaterThan(0));

  flushSync(() => buttons("Empty Trash")[0]!.click());
  await vi.waitFor(() => expect(document.body.textContent).toContain("2 items and everything"));
  show("alpha", "beta", "late");
  flushSync(() => buttons("Empty Trash").at(-1)!.click());
  await vi.waitFor(() => expect(drive).toHaveBeenCalledWith({ op: "deleteForever", ids: ["alpha", "beta"] }));
  root.unmount();
  host.remove();
  vi.unstubAllGlobals();
});
