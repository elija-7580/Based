// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astra Runde 2, Teil 9 (Drive): fehlender Ordner, Suche im Inhalt, mehrere Uploads, Auswahl während einer Aktion.
import type { DriveFile, DriveSnapshot } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { later, settle } from "../shell/testDom.js";
import { mountView } from "../test/dom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { DriveAction } from "../worker/drive.js";
import { DriveScreen } from "./DriveScreen.js";

vi.mock("../chat/mcp.js", () => ({ mcpRuntime: () => { const s = { connections: [] }; return { subscribe: () => () => undefined, getState: () => s }; } }));
vi.mock("./DriveSidebar.js", () => ({ DriveSidebar: () => null, StoragePicker: () => null }));
vi.mock("./DriveSources.js", () => ({ DriveSources: () => null }));
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: ({ children, main, count }: { children: unknown; main?: { label: string }; count: unknown }) => <>{count}{main ? <b data-testid="main">{main.label}</b> : null}{children}</> }));
const texts = vi.hoisted(() => new Map<string, string[]>());
vi.mock("./contentIndex.js", () => ({ fileText: async (_: unknown, f: DriveFile) => { const pages = texts.get(f.asset.id); return pages && { pages, paged: true }; } }));

const file = (id: string, name: string, o: Partial<DriveFile> = {}): DriveFile => ({ kind: "file", id, name, asset: { id: "h-" + id, name, size: 1 }, createdAt: 1, updatedAt: 1, starred: false, ...o }) as DriveFile;
const folder = (id: string, name: string) => ({ kind: "folder", id, name, createdAt: 1, updatedAt: 1, starred: false }) as DriveSnapshot["folders"][number];
let view: ReturnType<typeof mountView>, snap: DriveSnapshot, route: { name: "drive"; folder?: string };
const drive = vi.fn(async (_: DriveAction): Promise<unknown> => 1);
const assetPut = vi.fn(async (name: string) => ({ id: "h:" + name, name, size: 1 }));
const client = { drive, assetPut } as unknown as StoreClient;
const node = () => <DriveScreen client={client} route={route} onNavigate={() => undefined} state={{ ready: true, drive: snap } as unknown as ShellState} />;
const show = () => (view ? view.render(node()) : void (view = mountView(node())));
const row = (id: string) => document.querySelector<HTMLElement>(`[data-drive-row="${id}"]`);
const hits = () => document.querySelector<HTMLElement>('[data-testid="drive-content"]')?.textContent ?? "";
const drop = (...names: string[]) => {
  const e = new Event("drop", { bubbles: true, cancelable: true });
  Object.assign(e, { dataTransfer: { types: ["Files"], files: names.map((n) => new File(["x"], n)), items: [] } });
  (document.querySelector(".drive-table") ?? document.querySelector("main main") ?? view.host.firstElementChild!).dispatchEvent(e);
};
const search = (value: string) => {
  const el = document.querySelector<HTMLInputElement>("input[type=search], input[placeholder^=Search]")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear(); sessionStorage.clear(); texts.clear();
  drive.mockReset().mockResolvedValue(1);
  assetPut.mockReset().mockImplementation(async (name) => ({ id: "h:" + name, name, size: 1 }));
  view = undefined as never;
  route = { name: "drive" };
  snap = { files: [], folders: [] } as unknown as DriveSnapshot;
});
afterEach(() => { view.close(); vi.unstubAllGlobals(); });

it("E9-012: ein Ordner, den es nicht mehr gibt, nimmt nichts an", async () => {
  route = { name: "drive", folder: "team" };
  // Mit Inhalt: ein leerer Ordner trägt „Upload files“ in der Mitte statt im Kopf.
  snap = { files: [file("a", "Plan.pdf", { folderID: "team" })], folders: [folder("team", "Team")] } as unknown as DriveSnapshot;
  show();
  expect(document.querySelector('[data-testid="main"]')?.textContent).toBe("Upload files");
  snap = { files: [], folders: [] } as unknown as DriveSnapshot;
  show();
  expect(document.querySelector('[data-testid="main"]')).toBeNull();
  drop("a.txt");
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "N", shiftKey: true, bubbles: true }));
  await settle();
  expect(assetPut).not.toHaveBeenCalled();
  expect(drive).not.toHaveBeenCalled();
});

it("E9-016, 020, 021: Treffer im Inhalt gehören zur jetzigen Suche und Fassung, mit Ort und allen Seiten", async () => {
  texts.set("h-a", ["alpha alpha", "alpha", "alpha", "alpha", "alpha"]);
  snap = { files: [file("a", "Plan.pdf", { folderID: "team" })], folders: [folder("team", "Team")] } as unknown as DriveSnapshot;
  show();
  search("alpha");
  await vi.waitFor(() => expect(hits()).toContain("6 matches"));
  expect(hits()).toContain("My Drive / Team");
  expect(hits()).not.toContain("Page 4");
  view.press("Show 2 more pages");
  expect(hits()).toContain("Page 5");
  // Neuer Inhalt bei gleicher Dateizahl: der alte Ausschnitt ist sofort weg und wird neu gesucht.
  texts.set("h-b", ["beta"]);
  snap = { ...snap, files: [file("a", "Plan.pdf", { folderID: "team", asset: { id: "h-b", name: "Plan.pdf", size: 1 } })] } as DriveSnapshot;
  show();
  expect(hits()).not.toContain("alpha");
  search("beta");
  await vi.waitFor(() => expect(hits()).toContain("1 match"));
  search("nothing");
  await vi.waitFor(() => expect(hits()).not.toContain("beta"));
});

it("E9-018: zwei Stapel haben einen Fortschritt und ein Ergebnis", async () => {
  const slow = later<{ id: string; name: string; size: number }>();
  assetPut.mockImplementationOnce(() => slow.promise);
  snap = { files: [file("a", "A.zip")], folders: [] } as unknown as DriveSnapshot;
  show();
  drop("one.txt");
  await vi.waitFor(() => expect(assetPut).toHaveBeenCalledOnce());
  assetPut.mockRejectedValueOnce(new Error("too full"));
  drop("two.txt", "three.txt");
  await settle();
  expect(assetPut).toHaveBeenCalledOnce();
  slow.resolve({ id: "h:one", name: "one.txt", size: 1 });
  await vi.waitFor(() => expect(assetPut).toHaveBeenCalledTimes(3));
  await vi.waitFor(() => expect(document.body.textContent).toContain("“two.txt” couldn't be added: too full"));
  expect(document.body.textContent).toContain("2");
  expect(document.body.textContent).not.toContain("Adding");
});

it("E9-019: eine späte Antwort für A nimmt B nicht aus der Auswahl", async () => {
  const slow = later<number>();
  drive.mockImplementationOnce(() => slow.promise);
  snap = { files: [file("a", "A.zip"), file("b", "B.zip")], folders: [] } as unknown as DriveSnapshot;
  show();
  const click = (id: string, init: MouseEventInit = {}) => { const el = row(id)!; el.querySelector<HTMLElement>("a.drive-open")!.focus(); view.key(document.activeElement!, { key: "x", ...init }); };
  click("a");
  await vi.waitFor(() => expect(document.querySelector(".drive-selection-count")?.textContent).toBe("1 selected"));
  view.key(document.activeElement!, { key: "Delete" });
  await vi.waitFor(() => expect(drive).toHaveBeenCalledWith({ op: "trash", ids: ["a"] }));
  click("b");
  slow.resolve(1);
  await settle();
  expect(document.querySelector(".drive-selection-count")?.textContent).toBe("1 selected");
  expect(row("b")!.querySelector("[aria-selected=true], [aria-checked=true], input:checked") ?? (row("b")!.getAttribute("aria-selected") === "true" ? row("b") : null)).not.toBeNull();
});
