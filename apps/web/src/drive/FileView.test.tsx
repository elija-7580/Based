// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Ein Entwurf überschreibt nichts, was inzwischen von woanders kam, und geht nicht verloren, wenn die Datei weg ist.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DriveFile, DriveSnapshot } from "@based/core";
import type { StoreClient } from "../worker/client.js";
import { DriveHost, type DriveAction } from "../worker/drive.js";
import { FileView } from "./FileView.js";

const asked = vi.hoisted(() => ({ answer: "cancel" as "ok" | "alt" | "cancel", count: 0 }));
vi.mock("../shell/prompts.js", async (load) => ({ ...(await load<object>()), askThree: async () => { asked.count++; return asked.answer; } }));
const disk = vi.hoisted(() => ({ missing: "", saved: [] as string[] }));
vi.mock("./files.js", () => ({
  loadFile: async (_: unknown, f: { asset: { id: string } }) => (f.asset.id === disk.missing ? { ok: false, message: "Not here yet" } : { ok: true, bytes: new TextEncoder().encode("one").buffer }),
  downloadFile: async (_: unknown, _f: unknown, bytes?: ArrayBuffer) => { disk.saved.push(new TextDecoder().decode(bytes)); },
}));
vi.mock("./DriveSidebar.js", () => ({ DriveSidebar: () => null }));
vi.mock("./FilePreview.js", () => ({ FilePreview: () => null, TEXT_LIMITS: { maxBytes: 1e6 } }));
vi.mock("../components/Connected.js", () => ({ Connected: () => null }));

const went = vi.fn();
let host: HTMLElement, root: Root, files: DriveFile[], actions: DriveAction[];
const client = {
  assetPut: async (name: string, bytes: ArrayBuffer, mime: string) => ({ id: "h:" + new TextDecoder().decode(bytes), name, size: bytes.byteLength, mime }),
  drive: async (a: DriveAction) => {
    actions.push(a);
    // Der echte Weg im Worker entscheidet, ob ersetzt wird.
    const store = { snapshot: () => ({ files, folders: [] }), trash: () => 1,
      replaceContent: (id: string, asset: DriveFile["asset"]) => { files = files.map((f) => (f.id === id ? { ...f, asset } : f)); return files.find((f) => f.id === id); },
      addFile: (asset: DriveFile["asset"]) => { const f = { ...file(), id: "new", name: asset.name, asset }; files = [...files, f]; return f; } };
    return DriveHost.prototype.handle.call(Object.assign(Object.create(DriveHost.prototype) as object, { drive: store, store: { isReadOnly: false } }) as unknown as DriveHost, a);
  },
} as unknown as StoreClient;
const file = (): DriveFile => ({ kind: "file", id: "f", name: "notes.txt", asset: { id: "h:one", name: "notes.txt", size: 3, mime: "text/plain" }, starred: false, createdAt: 1, updatedAt: 1 });
const show = () => act(async () => root.render(<FileView client={client} snap={{ files, folders: [] } as unknown as DriveSnapshot} fileID="f" onNavigate={went} />));
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(label));
const click = (label: string) => act(async () => button(label)!.click());
const edit = async (text: string) => {
  await click("Edit");
  const area = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  sessionStorage.clear();
  files = [file()];
  actions = [];
  Object.assign(asked, { answer: "cancel", count: 0 });
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
  await show();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("ohne Änderung von außen wird die Datei selbst gespeichert", async () => {
  await edit("mine");
  await click("Save");
  expect(files.map((f) => [f.id, f.asset.id])).toEqual([["f", "h:mine"]]);
});

it("kam inzwischen ein anderer Inhalt, bleibt er stehen und der Entwurf wird eine eigene Datei", async () => {
  await edit("mine");
  files = [{ ...file(), asset: { ...file().asset, id: "h:theirs" } }];
  await show();
  await click("Save");
  expect(files.map((f) => [f.name, f.asset.id])).toEqual([["notes.txt", "h:theirs"], ["notes (your edit).txt", "h:mine"]]);
});

it("E9-013: fehlt die neue Fassung hier noch, bleibt der eigene Text lesbar und bearbeitbar", async () => {
  await edit("mine");
  disk.missing = "h:theirs";
  files = [{ ...file(), asset: { ...file().asset, id: "h:theirs" } }];
  await show();
  expect(host.querySelector("textarea")!.value).toBe("mine");
  expect(host.querySelector('[data-testid="drive-file-newer"]')).not.toBeNull();
  disk.missing = "";
});

it("E9-014: mit ungespeichertem Text fragt der Download, welche Fassung gemeint ist", async () => {
  disk.saved = [];
  await click("Download");
  expect(disk.saved).toEqual(["one"]);
  await edit("mine");
  for (const label of ["Your text, not saved yet", "The saved file"]) {
    await click("Download");
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.includes(label))!;
    await act(async () => { item.click(); await new Promise((r) => setTimeout(r, 20)); });
  }
  expect(disk.saved).toEqual(["one", "mine", "one"]);
});

it("ist die Datei weg, bleibt der Entwurf da und lässt sich als neue Datei sichern", async () => {
  await edit("mine");
  files = [];
  await show();
  await click("Save as a new file");
  expect(files.map((f) => [f.name, f.asset.id])).toEqual([["notes (your edit).txt", "h:mine"]]);
  expect(button("Save as a new file")).toBeUndefined();
  expect(went).toHaveBeenLastCalledWith({ name: "drive", file: "new" });
});

it("„Move to Trash“ löst erst den Entwurf auf: „Keep editing“ lässt die Datei liegen", async () => {
  await edit("mine");
  await act(async () => host.querySelector<HTMLButtonElement>(".drive-file-more button")!.click());
  const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find((b) => b.textContent?.includes("Move to Trash"))!;
  await act(async () => { item.click(); await new Promise((r) => setTimeout(r, 20)); });
  expect(asked.count).toBe(1);
  expect(actions).toEqual([]);
  expect(host.querySelector("textarea")!.value).toBe("mine");
});

it("endete die App beim Bearbeiten, geht es weiter; ersetzt wird auch dann nichts Neueres, und danach kommt nichts wieder", async () => {
  const again = async () => { await act(async () => root.unmount()); root = createRoot(host); await show(); };
  await edit("mine");
  files = [{ ...file(), asset: { ...file().asset, id: "h:theirs" } }];
  await again();
  expect(host.querySelector("textarea")!.value).toBe("mine");
  await click("Save");
  expect(files.map((f) => [f.name, f.asset.id])).toEqual([["notes.txt", "h:theirs"], ["notes (your edit).txt", "h:mine"]]);
  await again();
  expect(host.querySelector("textarea")).toBeNull();
  await edit("never mind");
  asked.answer = "alt";
  await click("Cancel");
  await again();
  expect(host.querySelector("textarea")).toBeNull();
});
