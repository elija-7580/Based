// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { aiSetting } from "../shell/ai.js";
import type { StoreClient } from "../worker/client.js";
import { ConnectionsScreen } from "./ConnectionsScreen.js";
import { registerConnectionSource } from "./sources.js";

vi.mock("./builtin.js", () => ({ MARKET_ORDER: [], registerBuiltinConnections: () => {} }));
vi.mock("./serverAgents.js", () => ({ registerServerAgentConnections: () => {} }));

test("MCP view keeps the catalogue out of the way and opens details without reconnecting", () => {
  const reconnect = vi.fn();
  const dispose = registerConnectionSource({
    id: "local", subscribe: () => () => {}, getVersion: () => 1,
    items: () => [{ id: "tool:demo", name: "Tracker", group: "tools", icon: "link", state: "reconnect",
      Edit: () => <p>Server address</p>, actions: [{ id: "reconnect", label: "Reconnect", run: reconnect }] }],
    offers: () => [{ id: "tool:example", group: "tools", icon: "link", purpose: "Example", name: "Example server", Form: () => null }],
  });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const prev = aiSetting.get();
  aiSetting.set(true);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const click = (label: string) => flushSync(() =>
    [...host.querySelectorAll<HTMLElement>("button, [role=radio], strong")].find((b) => b.textContent?.trim() === label)!.click());
  try {
    flushSync(() => root.render(<ConnectionsScreen client={client} embedded />));
    expect(host.textContent).toContain("Example server");
    click("MCP servers");
    expect(host.textContent).not.toContain("Example server");
    expect(host.textContent).toContain("Tracker");
    click("Browse integrations");
    expect(host.textContent).toContain("Example server");
    click("Hide integrations");
    click("Tracker");
    expect(document.querySelector("[data-testid=connection-dialog]")?.textContent).toContain("Server address");
    expect(reconnect).not.toHaveBeenCalled();
  } finally {
    root.unmount();
    host.remove();
    dispose();
    aiSetting.set(prev);
    Object.assign(proto, { showModal, close });
  }
});

test("two servers with the same name: Edit opens the row that was clicked", () => {
  const dispose = registerConnectionSource({
    id: "twins", subscribe: () => () => {}, getVersion: () => 1, offers: () => [],
    items: () => ["first", "second"].map((id) => ({ id: "tool:" + id, name: "Tracker", group: "tools" as const, icon: "link" as const, state: "connected" as const, Edit: () => <p>{"Token for " + id}</p>, actions: [] })),
  });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const prev = aiSetting.get();
  aiSetting.set(true);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<ConnectionsScreen client={client} embedded />));
    const row = host.querySelector<HTMLElement>('[data-row="tool:second"]')!;
    flushSync(() => row.querySelector<HTMLElement>("strong")!.click());
    const forms = [...host.querySelectorAll("[data-testid=connection-dialog]")];
    expect(forms.map((f) => f.textContent)).toEqual([expect.stringContaining("Token for second")]);
    expect(row.contains(forms[0]!)).toBe(true);
    // Jeder „Manage“-Knopf nennt für Vorlesehilfen seine Verbindung; zu sehen ist nur „Manage“.
    const manage = row.querySelector<HTMLElement>("[data-testid=connection-menu] button")!;
    expect(manage.getAttribute("aria-label") ?? manage.textContent).toBe("Manage Tracker");
    expect(manage.textContent).toBe("Manage");
  } finally {
    root.unmount();
    host.remove();
    dispose();
    aiSetting.set(prev);
  }
});

test("a sign-in that waits for the browser can be cancelled and does not hold up other connections", async () => {
  let cancelled = false;
  const pause = vi.fn();
  const dispose = registerConnectionSource({
    id: "waiting", subscribe: () => () => {}, getVersion: () => 1,
    items: () => [
      { id: "tool:slow", name: "Slow", group: "tools", icon: "link", state: "reconnect", actions: [{ id: "reconnect", label: "Sign in again", waits: true,
        run: (signal?: AbortSignal) => new Promise<void>((_, no) => signal!.addEventListener("abort", () => { cancelled = true; no(new Error("Cancelled.")); })) }] },
      { id: "tool:other", name: "Other", group: "tools", icon: "link", state: "reconnect", actions: [{ id: "reconnect", label: "Reconnect", run: pause }] },
    ],
    offers: () => [],
  });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const prev = aiSetting.get();
  aiSetting.set(true);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const button = (name: string) => [...host.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === name);
  try {
    flushSync(() => root.render(<ConnectionsScreen client={client} embedded />));
    flushSync(() => button("Sign in again Slow")!.click());
    flushSync(() => button("Reconnect Other")!.click());
    await vi.waitFor(() => expect(pause).toHaveBeenCalledOnce());
    flushSync(() => button("Cancel sign-in for Slow")!.click());
    await vi.waitFor(() => expect(button("Cancel sign-in for Slow")).toBeUndefined());
    expect(cancelled).toBe(true);
    // Selbst abgebrochen: keine Fehlermeldung.
    expect(document.body.textContent).not.toContain("Cancelled.");
  } finally {
    root.unmount();
    host.remove();
    dispose();
    aiSetting.set(prev);
  }
});

test("a list that could not be loaded is not an empty one", () => {
  const proto = Element.prototype as { scrollIntoView?: unknown };
  proto.scrollIntoView ??= () => {};
  const refresh = vi.fn();
  let problem: string | undefined = "Your Based server could not be reached.", version = 1, changed = () => {};
  const dispose = registerConnectionSource({ id: "away", subscribe: (fn) => { changed = fn; return () => {}; }, getVersion: () => version, items: () => [], offers: () => [], problem: () => problem, refresh });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<ConnectionsScreen client={client} embedded />));
    expect(host.textContent).toContain("Your connections could not be loaded. Your Based server could not be reached.");
    expect(host.querySelector("[data-testid=connections-count]")?.textContent).toBe("Could not be loaded");
    expect(host.textContent).not.toMatch(/No connections yet|Nothing is connected yet/);
    refresh.mockClear();
    flushSync(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Try again")!.click());
    expect(refresh).toHaveBeenCalledOnce();
    problem = undefined; version++;
    flushSync(() => changed());
    expect(host.textContent).toContain("Nothing is connected yet.");
    expect(host.textContent).not.toContain("could not be");
  } finally { root.unmount(); host.remove(); dispose(); }
});
