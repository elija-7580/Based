// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { Profiler } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { TabBar } from "../components/TabBar.js";
import { PaneDivider } from "./PaneDivider.js";
import { History } from "./router.js";
import { dockHandlers } from "./docking.js";
import { keyLabel } from "./keyHints.js";
import type { ShellState } from "../worker/client.js";

test("two numbered tabs can be paired by dragging to an edge or by clicking the split button", () => {
  window.history.replaceState(null, "", "#home");
  const history = new History(window, { load: () => undefined, save: () => undefined });
  history.openTab({ name: "tasks" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<main className="main" {...dockHandlers(history)}><TabBar history={history} client={{ subscribe: () => () => undefined, getState: () => ({ titles: new Map() }) as unknown as ShellState }} /></main>));
    const main = host.querySelector("main")!;
    main.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 600);
    const home = host.querySelector<HTMLElement>("[role=tab]")!;
    const transfer = { types: new Array<string>(), setData(name: string) { this.types.push(name); } };
    const drag = (el: HTMLElement, type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX });
      Object.defineProperty(event, "dataTransfer", { value: transfer });
      flushSync(() => { el.dispatchEvent(event); });
    };
    expect([...host.querySelectorAll(".key-badge")].map((e) => e.textContent)).toEqual([keyLabel("1"), keyLabel("2")]);
    drag(home, "dragstart", 120);
    drag(main, "dragover", 500);
    expect(main.dataset.dock).toBeUndefined();
    drag(main, "dragover", 40);
    expect(main.dataset.dock).toBe("left");
    drag(main, "drop", 40);
    expect(main.dataset.dock).toBeUndefined();
    expect(history.split).toMatchObject({ left: { route: { name: "home" } }, active: "right" });
    flushSync(() => host.querySelector<HTMLButtonElement>('[data-testid="split-close"]')!.click());
    expect(history.split).toBeFalsy();
    drag(main, "drop", 40);
    expect(history.split).toBeFalsy();
    flushSync(() => host.querySelector<HTMLButtonElement>('[data-testid="split-open"]')!.click());
    expect(history.split).toMatchObject({ right: { route: { name: "home" } }, active: "left" });
    expect(history.tabs).toHaveLength(2);
  } finally { root.unmount(); host.remove(); }
});

test("pane separator handles keyboard resizing, minimum width and double-click reset", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { value: 1000 });
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<PaneDivider />));
    const handle = host.querySelector<HTMLElement>('[role="separator"]')!;
    const press = (key: string) => handle.dispatchEvent(new KeyboardEvent("keydown", { key }));
    press("ArrowRight");
    expect(handle.getAttribute("aria-valuenow")).toBe("55");
    press("Home");
    expect(host.style.getPropertyValue("--pane-share")).toBe("0.36");
    press("End");
    expect(handle.getAttribute("aria-valuenow")).toBe("64");
    handle.dispatchEvent(new MouseEvent("dblclick"));
    expect(host.style.getPropertyValue("--pane-share")).toBe("0.5");
  } finally { root.unmount(); vi.unstubAllGlobals(); }
  expect(host.style.getPropertyValue("--pane-share")).toBe("");
});

test("ein fremder Titel vom Sync zeichnet die Reiter nicht neu, der Titel eines offenen schon", () => {
  window.history.replaceState(null, "", "#page-p1");
  const history = new History(window, { load: () => undefined, save: () => undefined });
  history.openTab({ name: "tasks" });
  const host = document.createElement("div"), root = createRoot(host), listeners = new Set<() => void>();
  let state = { titles: new Map([["p1", "Roses"], ["p2", "Tulips"]]) } as unknown as ShellState, commits = 0;
  const client = { subscribe: (run: () => void) => { listeners.add(run); return () => { listeners.delete(run); }; }, getState: () => state };
  const deliver = (titles: [string, string][]) => flushSync(() => { state = { ...state, titles: new Map(titles) }; for (const run of [...listeners]) run(); });
  try {
    flushSync(() => root.render(<Profiler id="tabs" onRender={() => { commits++; }}><TabBar history={history} client={client} /></Profiler>));
    commits = 0;
    deliver([["p1", "Roses"], ["p2", "Daisies"], ["p3", "New"]]);
    expect(commits).toBe(0);
    deliver([["p1", "Peonies"], ["p2", "Daisies"]]);
    expect(commits).toBe(1);
    expect(host.querySelector("[role=tab]")!.textContent).toContain("Peonies");
  } finally { root.unmount(); }
});
