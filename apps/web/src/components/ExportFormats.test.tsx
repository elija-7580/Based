// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { startTransition } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { flushSync } from "react-dom";
import type { StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";
import { ExportDialog } from "./ImportExport.js";
import { exportFromMenu } from "./Sidebar.js";
import { CopyNote } from "./CopyNote.js";

const got = vi.hoisted(() => [] as string[]);
vi.mock("../shell/download.js", () => ({ download: (f: { name: string }) => { got.push(f.name); } }));

let view: ReturnType<typeof mountView> | undefined;
afterEach(() => { view?.close(); vi.unstubAllGlobals(); });

it("Formate sind eine Gruppe: ein Tab-Stopp, Pfeiltasten wählen", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  view = mountView(<ExportDialog client={{} as StoreClient} pageID="P" onClose={() => undefined} />);
  const radios = [...document.querySelectorAll<HTMLElement>(".dialog-options [role=radio]")];
  const state = () => radios.map((r) => [r.getAttribute("aria-checked"), r.tabIndex].join()).indexOf("true,0");
  expect(radios.some((r) => r.hasAttribute("aria-selected"))).toBe(false);
  expect(radios.filter((r) => r.tabIndex === 0)).toHaveLength(1);
  expect(state()).toBe(0);
  view.key(radios[0]!, { key: "ArrowDown" });
  expect(state()).toBe(1);
  expect(document.activeElement).toBe(radios[1]);
  view.key(radios[1]!, { key: "ArrowUp" });
  view.key(radios[0]!, { key: "ArrowUp" });
  expect(state()).toBe(radios.length - 1);
});

// WebKit in der CI, 27.12.2026: Ein nachgeladener Dialog war schon zu sehen, hörte aber noch nicht auf Escape. Die Taste
// war dann verloren und er blieb offen.
it("Escape gilt vom ersten Moment an, in dem der Dialog zu sehen ist", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  const host = document.body.appendChild(document.createElement("div")), onClose = vi.fn(), root = createRoot(host);
  const seen = new Promise<void>((done) => {
    new MutationObserver((_, watch) => {
      if (!host.querySelector("[role=dialog]")) return;
      watch.disconnect();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      done();
    }).observe(host, { childList: true, subtree: true });
  });
  // Wie nach dem Laden eines Teils: nicht dringend, also laufen nachgelagerte Effekte erst später.
  startTransition(() => root.render(<ExportDialog client={{} as StoreClient} pageID="P" onClose={onClose} />));
  await seen;
  expect(onClose).toHaveBeenCalledOnce();
  root.unmount();
  host.remove();
});

const settle = () => new Promise((r) => setTimeout(r, 30));
it("Eine andere Auswahl verwirft das unvollständige Paket der vorigen", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  got.length = 0;
  const client = { exportPage: async () => ({ name: "old.zip", missingAttachments: 1, summary: "1 file is missing." }) } as unknown as StoreClient;
  view = mountView(<ExportDialog client={client} pageID="P" onClose={() => undefined} />);
  flushSync(() => document.querySelectorAll<HTMLElement>(".dialog-options [role=radio]")[1]!.click());
  const subpages = () => document.querySelector<HTMLInputElement>("[data-testid=html-export-options] input[type=checkbox]")!;
  flushSync(() => subpages().click());
  view.press("Export");
  await settle();
  expect(view.maybeButton("Download incomplete archive")).toBeTruthy();
  flushSync(() => subpages().click());
  expect(view.maybeButton("Download incomplete archive")).toBeUndefined();
  expect(view.maybeButton("Export")).toBeTruthy();
  expect(got).toEqual([]);
});

it("„Cancel“ während des Exports: danach kommt kein Download mehr", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  got.length = 0;
  let answer!: (f: unknown) => void;
  const client = { exportWorkspace: () => new Promise((r) => { answer = r; }) } as unknown as StoreClient;
  const v = view = mountView(<ExportDialog client={client} onClose={() => v.render(null)} />);
  v.press("Export");
  v.press("Cancel");
  answer({ name: "late.zip", summary: "" });
  await settle();
  expect(got).toEqual([]);
});

it("Export aus dem Seitenmenü: ein Fehler und fehlende Anhänge stehen im Hinweis", async () => {
  got.length = 0;
  view = mountView(<CopyNote />);
  await exportFromMenu({ exportPage: () => Promise.reject(new Error("Disk full")) } as never, "P", "html");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Disk full"));
  await exportFromMenu({ exportPage: async () => ({ name: "p.zip", missingAttachments: 2, summary: "2 files are missing." }) } as never, "P", "html");
  await vi.waitFor(() => expect(document.body.textContent).toContain("2 files are missing."));
  expect(got).toEqual([]);
  await exportFromMenu({ exportPage: async () => ({ name: "p.md", summary: "" }) } as never, "P", "markdown");
  expect(got).toEqual(["p.md"]);
});
