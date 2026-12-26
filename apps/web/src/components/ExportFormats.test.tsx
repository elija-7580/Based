// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";
import { ExportDialog } from "./ImportExport.js";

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
