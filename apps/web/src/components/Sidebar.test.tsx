// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { Profiler } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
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
