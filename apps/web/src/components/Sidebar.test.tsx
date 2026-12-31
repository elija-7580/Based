// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { Profiler } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Sidebar } from "./Sidebar.js";

it("Titel anderer Seiten und „Rückgängig möglich“ zeichnen die Leiste nicht neu, ein gezeigter Titel schon", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const outline = { workspaceName: "Garden", sections: [], children: {}, nodes: { p1: { kind: "page" }, p2: { kind: "page" } }, favorites: ["p1", "p2"], trash: [] };
  let state = {
    ready: true, outline, titles: new Map([["p1", "Roses"], ["p2", "Tulips"], ["row", "A task"]]),
    status: { state: "local", canUndo: false, canRedo: false },
  } as unknown as ShellState, draws = 0;
  const listeners = new Set<() => void>();
  const client = new Proxy({
    subscribe: (run: () => void) => { listeners.add(run); return () => { listeners.delete(run); }; },
    getState: () => state,
  } as Record<string, unknown>, { get: (at, name: string) => at[name] ?? (() => new Promise(() => undefined)) }) as unknown as StoreClient;
  const deliver = (part: Partial<ShellState>) => { draws = 0; flushSync(() => { state = { ...state, ...part }; for (const run of [...listeners]) run(); }); };
  const host = document.createElement("div"), root = createRoot(host), nothing = () => undefined;
  document.body.append(host);
  try {
    flushSync(() => root.render(
      <Profiler id="sidebar" onRender={() => { draws++; }}>
        <Sidebar split={false} client={client} route={{ name: "home" }} onNavigate={nothing} onOpenPage={nothing} onNewPage={async () => undefined} onQuickFind={nothing} onCreate={nothing} />
      </Profiler>));
    expect(host.textContent).toContain("Roses");
    deliver({ titles: new Map([["p1", "Roses"], ["p2", "Tulips"], ["row", "Renamed task"]]) });
    expect(draws).toBe(0);
    deliver({ status: { ...state.status, canUndo: true } });
    expect(draws).toBe(0);
    deliver({ titles: new Map([["p1", "Peonies"], ["p2", "Tulips"]]) });
    expect(draws).toBe(1);
    expect(host.textContent).toContain("Peonies");
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});

it.each(["wide", "folded", "pinned", "lowered", "hidden", "no AI"])("highlights Chat and Projects independently of their launchers (%s)", (mode) => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(min-width: 70rem)", addEventListener() {}, removeEventListener() {} }));
  const key = "based.sidebar.nav.v2";
  const children = ["chat", "projects"];
  const prefs = JSON.stringify({ pinned: mode === "pinned" ? children : [], hidden: mode === "hidden" ? children : [], lowered: mode === "lowered" ? ["tasks", "team"] : [] });
  localStorage.setItem(key, prefs);
  localStorage.setItem("based.sidebarHidden", mode === "folded" ? "1" : "0");
  const state = { ready: true, outline: { workspaceName: "Garden", sections: [], children: {}, nodes: {}, favorites: [], trash: [] },
    titles: new Map(), status: { state: "local" } };
  const nothing = () => undefined;
  const client = { subscribe: () => nothing, getState: () => state } as unknown as StoreClient;
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  const show = (route: Route, expected: string) => {
    flushSync(() => root.render(<Sidebar split={false} client={client} route={route} ai={mode !== "no AI"} onNavigate={nothing} onOpenPage={nothing} onNewPage={async () => undefined} onQuickFind={nothing} onCreate={nothing} />));
    expect(!!host.querySelector(".rail")).toBe(mode === "folded");
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("button[data-nav-id]")];
    expect(buttons.filter(b => b.getAttribute("aria-current") === "page").map(b => b.dataset.navId)).toEqual(expected ? [expected] : []);
    for (const child of children) expect(buttons.filter(b => b.dataset.navId === child)).toHaveLength(mode === "hidden" || mode === "no AI" ? 0 : 1);
    expect(localStorage.getItem(key)).toBe(prefs);
  };
  try {
    if (mode === "no AI") {
      show({ name: "chat" }, "");
      show({ name: "project", id: "p" }, "");
      show({ name: "tasks" }, "tasks");
      return;
    }
    show({ name: "chat", id: "a" }, mode === "hidden" ? "" : "chat");
    show({ name: "team" }, "team");
    show({ name: "team", tab: "projects" }, mode === "hidden" ? "" : "projects");
    show({ name: "project", id: "p" }, mode === "hidden" ? "" : "projects");
    show({ name: "tasks" }, "tasks");
  } finally {
    root.unmount(); host.remove(); localStorage.removeItem(key); localStorage.removeItem("based.sidebarHidden"); vi.unstubAllGlobals();
  }
});

it.each(["grouped", "pinned", "footer", "folded"])("keeps the active Meetings shortcut in sync with Calendar (%s)", (mode) => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(min-width: 70rem)", addEventListener() {}, removeEventListener() {} }));
  const key = "based.sidebar.nav.v2";
  const prefs = JSON.stringify({ pinned: mode === "pinned" || mode === "folded" ? ["calls"] : [],
    lowered: mode === "footer" ? ["calls"] : [], order: ["mail", "calls", "calendar"], hidden: [] });
  localStorage.setItem(key, prefs);
  localStorage.setItem("based.sidebarHidden", mode === "folded" ? "1" : "0");
  const state = { ready: true, outline: { workspaceName: "Garden", sections: [], children: {}, nodes: {}, favorites: [], trash: [] },
    titles: new Map(), status: { state: "local" } };
  const nothing = () => undefined;
  const client = { subscribe: () => nothing, getState: () => state } as unknown as StoreClient;
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  const navigate = vi.fn<(route: Route) => void>();
  const show = (route: Route, expected: string) => {
    flushSync(() => root.render(<Sidebar split={false} client={client} route={route} onNavigate={navigate} onOpenPage={nothing} onNewPage={async () => undefined} onQuickFind={nothing} onCreate={nothing} />));
    const selected = host.querySelectorAll<HTMLButtonElement>('button[data-nav-id][aria-current="page"]');
    expect([...selected].map(b => b.dataset.navId)).toEqual([expected]);
    expect(localStorage.getItem(key)).toBe(prefs);
  };
  try {
    show({ name: "calendar" }, "calendar");
    if (mode !== "grouped") {
      host.querySelector<HTMLButtonElement>('button[data-nav-id="calls"]')!.click();
      expect(navigate).toHaveBeenCalledWith({ name: "meetings" });
    }
    const selected = mode === "grouped" ? "calendar" : "calls";
    show({ name: "meetings" }, selected);
    show({ name: "calls" }, selected);
    show({ name: "calendar" }, "calendar");
  } finally {
    root.unmount(); host.remove(); localStorage.removeItem(key); localStorage.removeItem("based.sidebarHidden"); vi.unstubAllGlobals();
  }
});
