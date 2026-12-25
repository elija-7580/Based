// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { NotificationsScreen } from "./NotificationsScreen.js";

const drawn = vi.hoisted(() => ({ rows: 0 }));
vi.mock("@based/ui/astryx", async (original) => {
  const all = await original<typeof import("@based/ui/astryx")>();
  return { ...all, BasedListRow: (p: Parameters<typeof all.BasedListRow>[0]) => { drawn.rows += 1; return all.BasedListRow(p); } };
});
vi.mock("./ticker.js", () => ({ inboxTicker: () => ({ tick: async () => undefined }) }));
vi.mock("../tasks/runtime.js", () => {
  const ui = { ready: false, approvals: [] };
  return { tasksRuntime: () => ({ getState: () => ui, subscribe: () => () => undefined }) };
});

test("J zeichnet nur die alte und die neue Zeile neu, nicht die ganze Liste", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const now = Date.now() / 1000 - 978_307_200;
  const notifications = Array.from({ length: 60 }, (_, i) => ({
    id: "n" + i, updatedAt: now - i, data: { v: 1, kind: "runFinished", state: "seen", at: now - i * 60, key: "run:r" + i, title: "Agent finished", subject: "Bed " + i, actor: { kind: "agent", id: "a", name: "Gardener" }, target: { type: "run", id: "r" + i } },
  }));
  const client = { agents: async () => [], subscribe: () => () => undefined, getState: () => state } as unknown as StoreClient;
  const state = { ready: true, titles: new Map(), status: { state: "local" }, agents: { notifications, runs: [], tasks: [], projects: [], schedules: [], memories: [] } } as unknown as ShellState;
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<NotificationsScreen client={client} state={state} onNavigate={vi.fn()} showSuggestions={false} />));
    const list = host.querySelector<HTMLElement>("[data-testid=notifications-list]")!;
    expect(list.querySelectorAll("[role=option]")).toHaveLength(60);
    const press = () => flushSync(() => { list.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true })); });
    press();
    drawn.rows = 0;
    press();
    expect(list.querySelector("[aria-selected=true]")?.textContent).toContain("Bed 1");
    expect(drawn.rows).toBe(2);
    // Eine Meldung des Store, die den Eingang nicht betrifft, zeichnet keine Zeile.
    drawn.rows = 0;
    flushSync(() => root.render(<NotificationsScreen client={client} state={{ ...state, titles: new Map([["p", "New title"]]) }} onNavigate={vi.fn()} showSuggestions={false} />));
    expect(drawn.rows).toBe(0);
    // Ein neuer Stand vom Worker (lauter neue Objekte) zeichnet nur die Zeile, die sich geändert hat.
    const next = structuredClone(state.agents!);
    next.notifications![7]!.data.title = "Agent could not finish";
    flushSync(() => root.render(<NotificationsScreen client={client} state={{ ...state, agents: next }} onNavigate={vi.fn()} showSuggestions={false} />));
    expect(drawn.rows).toBe(1);
  } finally {
    root.unmount();
    host.remove();
    HTMLElement.prototype.scrollIntoView = scroll;
    vi.unstubAllGlobals();
  }
});
