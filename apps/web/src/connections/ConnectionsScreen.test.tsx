// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { aiSetting } from "../shell/ai.js";
import { mount } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { ConnectionsScreen } from "./ConnectionsScreen.js";
import { registerConnectionSource, type ConnectionItem } from "./sources.js";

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
    // Jeder „Manage“-Knopf nennt für Vorlesehilfen seine Verbindung; zu sehen ist nur das Zeichen.
    const manage = row.querySelector<HTMLElement>("[data-testid=connection-menu] button")!;
    expect(manage.getAttribute("aria-label") ?? manage.textContent).toBe("Manage Tracker");
    expect(manage.textContent).toBe("");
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
  const dispose = registerConnectionSource({ id: "away", subscribe: (fn) => { changed = fn; return () => {}; }, getVersion: () => version, items: () => [],
    offers: () => [{ id: "account:away", group: "accounts", icon: "mail", purpose: "", name: "Away", Form: () => null }], problem: () => problem, refresh });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<ConnectionsScreen client={client} embedded />));
    expect(host.textContent).toContain("Your connections could not be loaded. Your Based server could not be reached.");
    expect(host.querySelector("[data-testid=connections-count]")?.textContent).toBe("Could not be loaded");
    expect(host.textContent).not.toContain("Connect your apps");
    refresh.mockClear();
    flushSync(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Try again")!.click());
    expect(refresh).toHaveBeenCalledOnce();
    problem = undefined; version++;
    flushSync(() => changed());
    expect(host.querySelector("[data-testid=connections-count]")).toBeNull();
    expect(host.textContent).not.toContain("could not be");
    expect(host.textContent).toContain("Connect your apps");
  } finally { root.unmount(); host.remove(); dispose(); }
});

// Ruhe (elements.md v13, Punkt 15): laufende Zeilen schweigen, Abweichungen bleiben; Karten tragen eine Zeile, der Rest
// steht erst am offenen Angebot.
test("a healthy connection stays silent, a deviating one says what is wrong; offers keep their details behind the card", () => {
  (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView ??= () => {};
  const row = (id: string, more: Pick<ConnectionItem, "state"> & Partial<ConnectionItem>): ConnectionItem => ({ id: "calendar:" + id, name: id, group: "accounts" as const, icon: "calendar" as const, actions: [], ...more });
  const dispose = registerConnectionSource({
    id: "quiet", subscribe: () => () => {}, getVersion: () => 1,
    items: () => [
      row("Work", { state: "connected", detail: "calendar.test", stateText: "3 events in the next 7 days", offerID: "caldav:google" }),
      row("Team", { state: "paused", detail: "team.test" }),
      row("Club", { state: "connected", detail: "club.test", stateText: "Review deletions in People", notice: "Review deletions in People" }),
      row("Old", { state: "reconnect", detail: "old.test", stateText: "The link expired." }),
    ],
    offers: () => [{ id: "caldav:google", group: "accounts", icon: "calendar", purpose: "", name: "Google Calendar", Form: () => <p>Fields</p> }],
  });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  /** Was man sieht: ohne die Teile nur für Vorlesehilfen. */
  const visible = (el: Element) => { const copy = el.cloneNode(true) as Element; copy.querySelectorAll(".sr-only").forEach((x) => x.remove()); return copy.textContent!; };
  const line = (id: string) => host.querySelector(`[data-row="calendar:${id}"]`)!;
  try {
    flushSync(() => root.render(<ConnectionsScreen client={client} embedded />));
    expect(visible(line("Work"))).toBe("Workcalendar.test");
    expect(line("Work").textContent).toContain("3 events in the next 7 days");
    expect(line("Work").querySelector("[data-testid=connection-state]")?.textContent).toBe("Connected");
    expect(visible(line("Team"))).toContain("Paused");
    expect(visible(line("Club"))).toContain("Review deletions in People");
    expect(visible(line("Old"))).toMatch(/The link expired\..*Not connected/);
    expect(host.querySelector("[data-testid=connections-count]")?.textContent).toBe("1 needs attention");
    const card = host.querySelector<HTMLElement>('[data-row="add:caldav:google"]')!;
    expect(visible(card)).toBe("Google CalendarAdd anotherRead and edit your Google calendars");
    flushSync(() => card.click());
    expect(visible(card)).toContain("Works in Calendar and Home · Read and write · Sign in with Google");
    expect(visible(card)).toContain("in one sign-in");
    expect(visible(card)).toContain("Connected · calendar.test");
  } finally { root.unmount(); host.remove(); dispose(); }
});

test("no MCP servers: one sentence and the way to add one, once", () => {
  const dispose = registerConnectionSource({
    id: "none", subscribe: () => () => {}, getVersion: () => 1, items: () => [],
    offers: () => [{ id: "tool:custom", group: "tools", icon: "link", purpose: "", name: "Custom MCP server", Form: () => <p>Server address</p> }],
  });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const prev = aiSetting.get();
  aiSetting.set(true);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const named = (label: string) => [...host.querySelectorAll<HTMLElement>("button, [role=radio]")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === label);
  try {
    flushSync(() => root.render(<ConnectionsScreen client={client} embedded />));
    // Der Filter heißt, wonach er filtert, nicht „Category: All“.
    expect(host.textContent).toContain("Category");
    expect(host.textContent).not.toContain("Category: All");
    flushSync(() => named("MCP servers")[0]!.click());
    expect(host.querySelector("[data-testid=connections-empty]")?.textContent).toContain("No MCP servers yet");
    expect(named("Add MCP server")).toHaveLength(1);
    flushSync(() => named("Add MCP server")[0]!.click());
    expect(host.textContent).toContain("Server address");
    expect(host.querySelector("[data-testid=connections-empty]")).toBeNull();
  } finally {
    root.unmount();
    host.remove();
    dispose();
    aiSetting.set(prev);
  }
});

test("the focus waits for a form that checks first, and never takes it back from someone who moved on", async () => {
  let ready = () => {};
  const Checking = () => {
    const [done, setDone] = useState(false);
    ready = () => flushSync(() => setDone(true));
    return done ? <input aria-label="Client ID" /> : <p>Checking…</p>;
  };
  const dispose = registerConnectionSource({ id: "slow", subscribe: () => () => {}, getVersion: () => 1, items: () => [],
    offers: () => ["Slow", "Next"].map((name) => ({ id: "account:" + name, group: "accounts" as const, icon: "mail" as const, purpose: "", name, Form: Checking })) });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const view = mount(<ConnectionsScreen client={client} embedded />);
  const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  const focused = () => document.activeElement?.getAttribute("aria-label");
  try {
    view.press("Connect Slow");
    await frame();
    expect(focused()).toBe("Connect Slow");
    expect(document.activeElement?.getAttribute("role")).toBe("group");
    ready();
    await vi.waitFor(() => expect(focused()).toBe("Client ID"));

    view.press("Connect Next");
    await frame();
    view.button("Connect Slow")!.focus();
    ready();
    await frame();
    expect(focused()).toBe("Connect Slow");
  } finally { view.unmount(); dispose(); }
});
