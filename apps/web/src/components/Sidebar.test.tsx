// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { Profiler } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { areaSlot } from "../shell/areaSidebar.js";
import { PRIVATE_SECTION, sectionKey } from "@based/core";
import { currentLayout, updateLayout } from "../shell/layoutOptions.js";
import { AreaTopbar } from "../shell/AreaTopbar.js";
import type { PaneHistory, Route } from "../shell/router.js";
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

it.each([true, false])("die offene Seite ist nur an einer Stelle gefüllt (Seitenbaum: %s)", (pageTree) => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const before = currentLayout().pageTree;
  updateLayout({ pageTree });
  const outline = { workspaceName: "Garden", sections: [{ id: PRIVATE_SECTION, name: "Private" }], children: { [sectionKey(PRIVATE_SECTION)]: ["p1"] }, nodes: { p1: { kind: "page", section: PRIVATE_SECTION } }, favorites: ["p1"], trash: [] };
  const state = { ready: true, outline, titles: new Map([["p1", "Roses"]]), status: { state: "local" } } as unknown as ShellState;
  const client = new Proxy({ subscribe: () => () => undefined, getState: () => state } as Record<string, unknown>,
    { get: (at, name: string) => at[name] ?? (() => new Promise(() => undefined)) }) as unknown as StoreClient;
  const host = document.createElement("div"), root = createRoot(host), nothing = () => undefined;
  document.body.append(host);
  try {
    flushSync(() => root.render(<Sidebar split={false} client={client} route={{ name: "page", id: "p1" }} onNavigate={nothing} onOpenPage={nothing} onNewPage={async () => undefined} onQuickFind={nothing} onCreate={nothing} />));
    const rows = [...host.querySelectorAll<HTMLElement>(".tree-row")].filter((r) => r.getAttribute("aria-label") === "Roses");
    expect(rows.map((r) => r.classList.contains("active"))).toEqual(pageTree ? [false, true] : [true]);
    expect(rows.every((r) => r.getAttribute("aria-selected") === "true")).toBe(true);
  } finally { root.unmount(); host.remove(); updateLayout({ pageTree: before }); vi.unstubAllGlobals(); }
});

it("der Fuß schweigt, solange alles gespeichert ist, und wird sonst ein Knopf; kein Typ am Namen, keine Zahl am Papierkorb", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const outline = { workspaceName: "Garden", sections: [], children: {}, nodes: { p1: { kind: "database", libraryType: { name: "Task", color: "blue" } } }, favorites: ["p1"], trash: [{ id: "old", title: "Old" }] };
  let state = { ready: true, outline, titles: new Map([["p1", "Chores"]]), status: { state: "local", persistent: true } } as unknown as ShellState;
  const listeners = new Set<() => void>(), went: Route[] = [], nothing = () => undefined;
  const client = new Proxy({ subscribe: (run: () => void) => { listeners.add(run); return () => { listeners.delete(run); }; }, getState: () => state } as Record<string, unknown>,
    { get: (at, name: string) => at[name] ?? (() => new Promise(() => undefined)) }) as unknown as StoreClient;
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  const status = () => host.querySelector<HTMLElement>("[data-testid=sync-status]")!;
  const report = (next: object) => flushSync(() => { state = { ...state, status: next } as unknown as ShellState; for (const run of [...listeners]) run(); });
  try {
    flushSync(() => root.render(<Sidebar split={false} client={client} route={{ name: "home" }} onNavigate={(r) => { went.push(r); }} onOpenPage={nothing} onNewPage={async () => undefined} onQuickFind={nothing} onCreate={nothing} />));
    expect(status().className).toBe("sr-only");
    expect(status().dataset.state).toBe("local");
    expect(host.querySelector("[data-testid=sync-card]")).toBeNull();
    expect([...host.querySelectorAll("[role=treeitem]")].map((row) => row.textContent)).toContain("Chores");
    expect(host.querySelector("[data-nav-id=trash]")!.textContent).toBe("");
    report({ state: "memory", persistent: false });
    expect(status().textContent).toBe("Not saved");
    status().querySelector("button")!.click();
    expect(went).toEqual([{ name: "settings", page: "sync" }]);
    report({ state: "synced", persistent: true, assets: { uploads: 2, downloads: 0, failed: 0 } });
    expect(status().textContent).toBe("2 files uploading");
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

it.each(["foryou", "agent"])("%s: der Bereich behält seinen Namen, ein Lauf nennt seine Arbeit im Kopf", (name) => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  const nothing = () => undefined;
  const state = { ready: true, outline: { workspaceName: "Garden", sections: [], children: {}, nodes: {}, favorites: [], trash: [] }, titles: new Map(), status: { state: "local" },
    agents: { runs: [{ id: "r1", data: { kind: "subagent", status: "done", title: "Water the beds" } }], projects: [], tasks: [], squads: [], agents: [], schedules: [], plans: [] } };
  const client = { subscribe: () => nothing, getState: () => state } as unknown as StoreClient;
  const route: Route = name === "foryou" ? { name: "foryou", at: "today" } : { name: "agent", id: "r1" };
  const history = { subscribe: () => nothing, canBack: false, canForward: false, back: nothing, forward: nothing } as unknown as PaneHistory;
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  try {
    flushSync(() => root.render(<>
      <Sidebar split={false} client={client} route={route} ai onNavigate={nothing} onOpenPage={nothing} onNewPage={async () => undefined} onQuickFind={nothing} onCreate={nothing} />
      <AreaTopbar route={route} history={history} onNavigate={nothing} />
    </>));
    expect(areaSlot.name()).toBe(name === "foryou" ? "Inbox" : "Agents");
    expect(host.querySelector(".area-topbar [aria-current=page], .area-topbar .crumb-destination")!.textContent).toBe(name === "foryou" ? "Suggestion lists" : "Water the beds");
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});
