// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { connectIntent } from "../connections/intent.js";
import { areaSlot } from "../shell/areaSidebar.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { CalendarScreen } from "./CalendarScreen.js";
import { calendarStore } from "./store.js";

vi.mock("../mail/store.js", () => ({
  serverAccess: async () => ({ url: "https://test.invalid", token: "example" }),
  mailStore: () => ({ getState: () => ({ accounts: [], availability: "ready" }), subscribe: () => () => {} }),
}));
vi.mock("./store.js", async original => {
  const module = await original<typeof import("./store.js")>();
  const store = new module.CalendarStore({ vault: { getSecret: async () => undefined, setSecret: async () => {} } });
  return { ...module, calendarStore: () => store };
});

const sidebar = document.createElement("aside");
let page: ReturnType<typeof mountView>;
afterEach(() => {
  page?.close();
  areaSlot.set(null);
  sidebar.remove();
  connectIntent.take();
  vi.unstubAllGlobals();
});

it("offers calendar setup ahead of a long calendar list and opens the filtered connections", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = () => {};
  const calendars = Array.from({ length: 30 }, (_, i) => ({ account: "team", id: "c" + i, name: "Team " + i, readOnly: false }));
  const startMs = new Date().setHours(10, 0, 0, 0);
  const events = [{ id: "e", title: "Check in", calendarID: "c0", startMs, endMs: startMs + 1800000, allDay: false }];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => String(input).endsWith("/accounts")
    ? Response.json({ accounts: [{ id: "team", name: "Team", user: "plan@example.org", server: "https://calendar.example.org/" }] })
    : Response.json({ calendars, events }));
  document.body.append(sidebar);
  areaSlot.set(sidebar);
  const onNavigate = vi.fn();
  const client = {
    subscribe: () => () => {}, getState: () => ({ status: { state: "local" } }),
    dueItems: async () => [], agents: async () => [], datedSources: async () => [],
  } as unknown as StoreClient;
  page = mountView(<CalendarScreen client={client} onNavigate={onNavigate} />);
  await vi.waitFor(() => expect(sidebar.textContent).toContain("Team 29"));
  await vi.waitFor(() => expect(page.host.textContent).toContain("Check in"));
  expect(calendarStore().getState().events).toMatchObject([{ title: "Check in" }]);
  expect(sidebar.textContent).toMatch(/Connect a calendar.*Team 0/);
  page.press("Connect a calendar");
  expect(onNavigate).toHaveBeenCalledWith({ name: "settings", page: "my-connections" });
  expect(connectIntent.take()).toBe("part:calendar");
});
