// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Cover: die letzte Wahl gilt, „Cancel“ verwirft wirklich, und nie steht das Bild der vorigen Seite da.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryPersistence, WorkspaceStore, coverHeight, pageCover, setPageCover, type Block } from "@based/core";
import { mountView } from "../test/dom.js";

const bridge = vi.hoisted(() => ({ at: undefined as unknown }));
vi.mock("../assetBridge.js", async (load) => ({ ...(await load<object>()), assets: () => bridge.at }));
const { CoverPicker, PageCoverBand } = await import("./PageCover.js");

let view: ReturnType<typeof mountView>, store: WorkspaceStore, sent: ((url: string) => void)[], closed: number;
const settle = () => new Promise((r) => setTimeout(r, 20));
const pick = () => {
  const el = document.querySelector<HTMLInputElement>("[data-testid=cover-file]")!;
  Object.defineProperty(el, "files", { configurable: true, value: [new File(["x"], "sea.png", { type: "image/png" })] });
  flushSync(() => { el.dispatchEvent(new Event("change", { bubbles: true })); });
};
const picker = () => <CoverPicker store={store} pageID="P" hasCover={false} onClose={() => { closed++; }} />;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence([{ kind: "block", data: { id: "P", type: "page", parent: "s:private", order: "a", text: [{ text: "P" }] } as unknown as Block }]) });
  sent = []; closed = 0;
  bridge.at = { uploadFile: () => new Promise<string>((r) => { sent.push(r); }), resolveFileUrl: async (u: string) => "blob:" + u };
  view = mountView(null);
});
afterEach(() => { view.close(); vi.unstubAllGlobals(); });

it("ein Bild, das noch hochlädt, überschreibt keine spätere Wahl und kommt nach dem Schließen nicht mehr", async () => {
  view.render(picker());
  pick();
  flushSync(() => document.querySelector<HTMLButtonElement>('button[aria-label="Gradient 1"]')!.click());
  const chosen = pageCover(store, "P");
  sent[0]!("based-asset://late");
  await settle();
  expect(pageCover(store, "P")).toEqual(chosen);
  expect(closed).toBe(1);
  view.render(null);
  view.render(picker());
  pick();
  view.render(null);
  sent[1]!("based-asset://later");
  await settle();
  expect(pageCover(store, "P")).toEqual(chosen);
});

it("kann nichts gespeichert werden, steht es da, statt still zu enden", async () => {
  bridge.at = undefined;
  view.render(picker());
  pick();
  await settle();
  expect(document.querySelector("[role=alert]")?.textContent).toContain("Couldn’t save this image");
});

it("Enter auf „Cancel“ speichert nicht, und ein laufender Zug endet mit", async () => {
  setPageCover(store, "P", { gradient: { _0: 1 } });
  const before = coverHeight(store, "P");
  view.render(<PageCoverBand store={store} pageID="P" readOnly={false} position={0.5} />);
  view.press("Resize");
  const grip = document.querySelector<HTMLElement>(".page-cover [role=separator], .page-cover-resize")!;
  grip.setPointerCapture = () => undefined;
  const pointer = async (type: string, clientY: number) => { grip.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientY, button: 0 }), { pointerId: 1 })); await settle(); };
  await pointer("pointerdown", 100);
  await pointer("pointermove", 160);
  const scale = () => document.querySelector<HTMLElement>(".page-cover")!.style.getPropertyValue("--cover-scale");
  expect(scale()).not.toBe(String(before));
  view.key(view.maybeButton("Cancel")!, { key: "Enter" });
  expect(coverHeight(store, "P")).toBe(before);
  view.press("Cancel");
  await pointer("pointermove", 200);
  expect(scale()).toBe(String(before));
});

it("bis das neue Bild da ist, steht nicht das der vorigen Seite im Cover", async () => {
  setPageCover(store, "P", { asset: { _0: { id: "one", name: "one", size: 1 } } });
  const band = () => <PageCoverBand store={store} pageID="P" readOnly={false} position={0.5} />;
  view.render(band());
  await settle();
  expect(document.querySelector(".page-cover img")).not.toBeNull();
  bridge.at = { resolveFileUrl: () => new Promise(() => undefined) };
  setPageCover(store, "P", { asset: { _0: { id: "two", name: "two", size: 1 } } });
  view.render(<PageCoverBand store={store} pageID="P" readOnly={false} position={0.4} />);
  expect(document.querySelector(".page-cover img")).toBeNull();
});
