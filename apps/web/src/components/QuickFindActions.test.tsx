// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { registerObjectSource, resetObjectDirectory } from "../shell/objectDirectory.js";
import { registerBuiltinObjectSources } from "../shell/objectSources.js";
import { objectAt } from "../shell/objects.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import type { QuickFindHit } from "../worker/protocol.js";
import { QuickFind } from "./QuickFind.js";

const hit: QuickFindHit = { pageID: "notes/1", title: "Greenhouse", path: "Garden", kind: "page", blockID: "schedule%2", snippet: "Replace panes" };
const target = { name: "page", id: hit.pageID, block: hit.blockID };

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  if (!globalThis.CSS?.escape) vi.stubGlobal("CSS", { escape: (value: string) => value.replace(/:/g, "\\:") });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
});
afterEach(() => {
  resetObjectDirectory();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

test("the directory distinguishes equal names by parent and omits descendants of trashed folders", async () => {
  const drive = {
    folders: [
      { kind: "folder", id: "n", name: "North" }, { kind: "folder", id: "s", name: "South" },
      { kind: "folder", id: "n1", name: "Greenhouse", folderID: "n" },
      { kind: "folder", id: "s1", name: "Greenhouse", folderID: "s" },
      { kind: "folder", id: "old", name: "Old", trashedAt: 1 },
      { kind: "folder", id: "gone", name: "Greenhouse", folderID: "old" },
    ],
    files: [{ kind: "file", id: "gone2", name: "Greenhouse.pdf", folderID: "gone" }],
  };
  const off = registerBuiltinObjectSources({
    subscribeObjects: () => () => undefined, subscribe: () => () => undefined,
    getState: () => ({ drive, agents: { projects: [{ id: "p", name: "Greenhouse" }], runs: [] }, chats: [] }),
    customers: async () => ({ people: [], companies: [] }), calls: async () => [], agents: async () => [],
  } as unknown as StoreClient);
  for (const type of ["mail", "notion"]) registerObjectSource({ type, list: async () => [] });
  const view = searchView();
  try {
    view.type("Greenhouse");
    const rows = () => [...view.host.querySelectorAll<HTMLElement>('[data-testid="qf-object"]')];
    await vi.waitFor(() => expect(rows().some(row => objectAt(row)?.ref.type === "project")).toBe(true));
    expect(rows()).toHaveLength(3);
    for (const [id, label] of [["n1", "North"], ["s1", "South"], ["p", "Project"]] as const) {
      const row = rows().find(el => objectAt(el)?.ref.id === id)!;
      expect(row.textContent).toContain(label);
      flushSync(() => row.click());
      expect(view.open).toHaveBeenLastCalledWith(id === "p" ? { name: "project", id } : { name: "drive", folder: id }, undefined);
    }
    flushSync(() => view.row()!.click());
    expect(view.onOpen).toHaveBeenCalledWith(hit.pageID, hit.blockID);
  } finally { view.close(); off(); }
});

test("a previous folder cannot be opened while the directory searches for a new name", async () => {
  registerObjectSource({ type: "folder", search: term => term === "garden" ? Promise.resolve([{ id: "n", title: "Garden" }]) : new Promise(() => {}) });
  const view = searchView(() => new Promise(() => {}));
  try {
    view.type("Garden");
    await vi.waitFor(() => expect(view.row()?.textContent).toContain("Garden"));
    expect(objectAt(view.row())?.ref.id).toBe("n");
    view.type("Tulips");
    expect(view.row()?.getAttribute("aria-disabled")).toBe("true");
    view.key(view.input, { key: "ArrowRight" });
    expect(view.host.querySelector('[aria-label="Actions"]')).toBeNull();
    expect(objectAt(view.row())).toBeUndefined();
  } finally { view.close(); }
});

function searchView(search: (term: string) => Promise<{ hits: QuickFindHit[] }> = async () => ({ hits: [hit] })) {
  const client = {
    subscribe: () => () => undefined, getState: () => ({}), warmSearch: async () => {}, cancelSearch: () => {},
    search, searchChats: async () => [],
  } as unknown as StoreClient;
  const open = vi.fn(), copy = vi.fn(), onOpen = vi.fn(), onClose = vi.fn();
  const view = mountView(<QuickFind desktop client={client} titles={new Map()} recent={[]} objects={{ open, copy }} onOpen={onOpen} onClose={onClose} />);
  const input = view.host.querySelector("input")!;
  const type = (value: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const row = () => view.host.querySelector<HTMLElement>('[aria-label="Results"] [role="option"]');
  return { ...view, input, type, row, open, copy, onOpen, onClose };
}

test("a content result keeps the matching block for the context menu and keyboard actions", async () => {
  const view = searchView();
  try {
    view.type("panes");
    await vi.waitFor(() => expect(view.row()?.textContent).toContain("panes"));
    view.key(view.input, { key: "ArrowRight" });
    expect(view.host.querySelector('[aria-label="Actions"]')).toBeTruthy();
    view.key(view.input, { key: "ArrowDown" });
    view.key(view.input, { key: "Enter" });
    expect(view.open).toHaveBeenCalledWith(target, "tab");
    expect(objectAt(view.row())?.ref).toEqual({ type: "page", id: hit.pageID, block: hit.blockID });
  } finally { view.close(); }
});

test("copy link from the search actions preserves the block, including escaped characters", async () => {
  const view = searchView();
  try {
    view.type("panes");
    await vi.waitFor(() => expect(view.row()).toBeTruthy());
    view.key(view.input, { key: "ArrowRight" });
    const copy = [...view.host.querySelectorAll<HTMLElement>('[aria-label="Actions"] [role="option"]')].find(el => el.textContent === "Copy link");
    flushSync(() => copy!.click());
    expect(view.copy).toHaveBeenCalledWith("based://page/notes%2F1#schedule%252");
  } finally { view.close(); }
});

test("typing a new query cannot open actions for the previous page while results load", async () => {
  let release!: (response: { hits: QuickFindHit[] }) => void;
  const delayed = new Promise<{ hits: QuickFindHit[] }>(resolve => { release = resolve; });
  const view = searchView(term => term === "panes" ? Promise.resolve({ hits: [hit] }) : delayed);
  try {
    view.type("panes");
    await vi.waitFor(() => expect(view.row()).toBeTruthy());
    view.type("tulips");
    const old = view.row()!;
    expect(old.getAttribute("aria-disabled")).toBe("true");
    expect(objectAt(old)).toBeUndefined();
    flushSync(() => old.click());
    expect(view.onOpen).not.toHaveBeenCalled();
    view.key(view.input, { key: "ArrowRight" });
    expect(view.host.querySelector('[aria-label="Actions"]')).toBeNull();
    expect(view.host.querySelector('[aria-label="Show actions"]')).toBeNull();
    expect(view.open).not.toHaveBeenCalled();
    view.key(view.input, { key: "Enter", altKey: true });
    release({ hits: [{ ...hit, pageID: "notes/2", blockID: "tulips" }] });
    await vi.waitFor(() => expect(view.open).toHaveBeenCalledWith({ name: "page", id: "notes/2", block: "tulips" }, "split"));
    expect(view.open).toHaveBeenCalledOnce();
  } finally { view.close(); }
});

test("retry after a failed search keeps the query but does not replay a pending Enter", async () => {
  let offline = true;
  const view = searchView(async () => {
    if (offline) throw new Error("Offline");
    return { hits: [hit] };
  });
  try {
    view.type("panes");
    view.key(view.input, { key: "Enter" });
    await vi.waitFor(() => expect(view.host.querySelector('section[role="status"]')?.textContent).toContain("Couldn’t load"));
    offline = false;
    view.press("Retry");
    await vi.waitFor(() => expect(view.row()).toBeTruthy());
    expect(view.input.value).toBe("panes");
    expect(view.onOpen).not.toHaveBeenCalled();
    view.key(view.input, { key: "Enter" });
    expect(view.onOpen).toHaveBeenCalledWith(hit.pageID, hit.blockID);
  } finally { view.close(); }
});

test("a second failed search advises reloading, a successful one clears the advice", async () => {
  let offline = true, calls = 0;
  const view = searchView(async () => {
    calls++;
    if (offline) throw new Error("Part of Based couldn't load.");
    return { hits: [hit] };
  });
  const status = () => view.host.querySelector('section[role="status"]')?.textContent ?? "";
  try {
    view.type("panes");
    await vi.waitFor(() => expect(status()).toContain("Couldn’t load"));
    expect(status()).not.toContain("reload");
    // Weitertippen ist kein neuer Versuch: Der Rat kommt erst, wenn „Retry“ nicht half
    for (const text of ["pane", "pan"]) {
      const before = calls;
      view.type(text);
      await vi.waitFor(() => expect(calls).toBeGreaterThan(before));
      await new Promise((done) => setTimeout(done, 20));
      expect(status()).not.toContain("reload");
    }
    view.press("Retry");
    await vi.waitFor(() => expect(status()).toContain("Save any open work, then reload Based."));
    // Neu laden nimmt ungesicherte Eingaben mit: Das tut nur, wer vorher sichern konnte
    expect(view.maybeButton("Reload")).toBeFalsy();
    offline = false;
    view.press("Retry");
    await vi.waitFor(() => expect(view.row()).toBeTruthy());
    expect(status()).toBe("");
    offline = true;
    view.type("glass");
    await vi.waitFor(() => expect(status()).toContain("Couldn’t load"));
    expect(status()).not.toContain("reload");
  } finally { view.close(); }
});

test("an empty result offers Clear search, keeps the dialog open and returns focus to the input", async () => {
  const view = searchView(async () => ({ hits: [] }));
  try {
    view.type("z".repeat(200));
    await vi.waitFor(() => expect(view.host.querySelector('[data-testid="qf-none"]')).toBeTruthy());
    view.maybeButton("Clear search")?.focus();
    view.press("Clear search");
    expect(view.input.value).toBe("");
    expect(document.activeElement).toBe(view.input);
    expect(view.onClose).not.toHaveBeenCalled();
  } finally { view.close(); }
});

test("typing inside the actions sub-mode filters actions without discarding the search query", async () => {
  const view = searchView();
  try {
    view.type("panes");
    await vi.waitFor(() => expect(view.row()).toBeTruthy());
    view.key(view.input, { key: "ArrowRight" });
    expect(view.host.querySelector('[aria-label="Actions"]')).toBeTruthy();
    expect(view.input.value).toBe("");
    view.type("copy");
    const options = [...view.host.querySelectorAll<HTMLElement>('[aria-label="Actions"] [role="option"]')];
    expect(options.map((el) => el.textContent)).toEqual(["Copy link"]);
    view.type("");
    view.key(view.input, { key: "Backspace" });
    expect(view.host.querySelector('[aria-label="Actions"]')).toBeNull();
    expect(view.input.value).toBe("panes");
    view.key(view.input, { key: "ArrowRight" });
    view.type("copy");
    view.key(view.input, { key: "Enter" });
    expect(view.copy).toHaveBeenCalledWith("based://page/notes%2F1#schedule%252");
  } finally { view.close(); }
});
