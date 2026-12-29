// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createPage, MemoryPersistence, renamePage, WorkspaceStore } from "@based/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { DraftPages } from "./DraftPages.js";

vi.mock("@based/ui/astryx", async original => ({
  ...await original<typeof import("@based/ui/astryx")>(),
  BasedDialog: ({ title, children, actions }: import("react").PropsWithChildren<{ title: string; actions: import("react").ReactNode }>) =>
    <div role="dialog">{title}{children}{actions}</div>,
}));
const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); vi.unstubAllGlobals(); });

async function mount(text: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("main"));
  const field = { current: document.body.appendChild(document.createElement("textarea")) };
  field.current.value = "@Same and @Same";
  field.current.setSelectionRange(3, 7);
  const root = createRoot(host);
  const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
  const titles = new Map(["one", "two"].map(id => [createPage(store, { id, title: "Same" }), "Same"]));
  const close = vi.fn(), openPage = vi.fn(async () => ({ store, close }));
  const listeners = new Set<() => void>();
  const client = { openPage, getState: () => ({ ready: true, titles }),
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
  } as unknown as StoreClient;
  await act(async () => root.render(<DraftPages client={client} field={field} text={text} />));
  const preview = (index: number) => act(async () => { host.querySelectorAll("button")[index]!.click(); });
  const revoke = (id: string) => act(async () => { titles.delete(id); listeners.forEach(fn => fn()); });
  cleanup.push(() => { act(() => root.unmount()); host.remove(); field.current.remove(); });
  return { host, store, openPage, preview, revoke, close, field };
}

it("never turns a typed name into a page reference", async () => {
  const { host, openPage } = await mount("@Same and @Same");
  expect(host.querySelector("button")).toBeNull();
  expect(openPage).not.toHaveBeenCalled();
});

it("opens only the chosen ID on demand and restores the selection without changing the text", async () => {
  const { host, store, openPage, preview, close, field } = await mount("[Same](based://page/one) and [Same](based://page/two)");
  renamePage(store, "two", "New title");
  expect(openPage).not.toHaveBeenCalled();
  await preview(1);
  expect(openPage).toHaveBeenCalledWith("two");
  expect(host.querySelector("[role=dialog]")?.textContent).toContain("New title");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("#page-two");
  await act(async () => { host.querySelector<HTMLButtonElement>("[role=dialog] button")!.click(); });
  await vi.waitFor(() => expect(document.activeElement).toBe(field.current));
  expect([field.current.selectionStart, field.current.selectionEnd]).toEqual([3, 7]);
  expect(field.current.value).toBe("@Same and @Same");
  expect(close).toHaveBeenCalledOnce();
});

it("removes the preview and link when the page is no longer available", async () => {
  const { host, store, preview, revoke, close } = await mount("[Same](based://page/one)");
  renamePage(store, "one", "Private title");
  await preview(0);
  expect(host.textContent).toContain("Private title");
  await revoke("one");
  expect(host.textContent).not.toContain("Private title");
  expect(host.querySelector("a")).toBeNull();
  expect(host.textContent).toContain("Page unavailable");
  expect(close).toHaveBeenCalledOnce();
});
