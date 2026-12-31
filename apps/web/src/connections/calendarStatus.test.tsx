// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { ConnectionsScreen } from "./ConnectionsScreen.js";
import { connectIntent } from "./intent.js";
import { mergeAccounts } from "./model.js";
import { offerStatus } from "./providers.js";
import { registerConnectionSource, type ConnectionItem } from "./sources.js";

vi.mock("./builtin.js", () => ({ MARKET_ORDER: [], registerBuiltinConnections: () => {} }));
vi.mock("./serverAgents.js", () => ({ registerServerAgentConnections: () => {} }));

let page: ReturnType<typeof mountView>;
let dispose: () => void;
afterEach(() => { page?.close(); dispose?.(); vi.unstubAllGlobals(); });

const mail: ConnectionItem = {
  id: "mail:demo", name: "Team", group: "accounts", icon: "mail", account: "test@example.org",
  offerID: "account:icloud", state: "connected", actions: [], Edit: () => <p>Edit mail</p>,
  finishInEdit: "Connect calendar", Finish: () => <p>Apple ID</p>,
};
const calendar: ConnectionItem = {
  id: "caldav:demo", name: "Team calendar", group: "accounts", icon: "calendar", account: "test@example.org",
  offerID: "account:icloud", state: "configured", actions: [],
};
async function open(items: ConnectionItem[]) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("CSS", { escape: (s: string) => s });
  HTMLElement.prototype.scrollIntoView = () => {};
  dispose = registerConnectionSource({
    id: "fixture", subscribe: () => () => {}, getVersion: () => 1,
    items: () => [...items, { id: "model:extra", name: "AI model", group: "models", icon: "model", state: "configured", actions: [] }],
    offers: () => ["account:icloud", "caldav:other", "caldav:google", "calendar:ics"].map(id =>
      ({ id, name: id, group: "accounts", icon: "calendar", purpose: "", Form: () => <p>New account</p> })),
  });
  const status = { state: "local" };
  connectIntent.set("part:calendar");
  page = mountView(<ConnectionsScreen client={{ subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient} embedded />);
  await vi.waitFor(() => expect(page.host.textContent).not.toContain("AI model"));
}

it("the iCloud offer also shows Mail only, and the calendar filter opens the dedicated form by click and keyboard", async () => {
  await open([mail]);
  const row = page.host.querySelector<HTMLElement>('[data-row="mail:demo"]')!;
  const offer = page.host.querySelector<HTMLElement>('[data-row="add:account:icloud"]')!;
  expect(row.querySelector('[data-testid="connection-state"]')?.textContent).toBe("Mail only");
  expect(offer.querySelector('[data-testid="offer-state"]')?.textContent).toMatch(/^Mail only/);
  expect(page.host.querySelector('.conn-state[data-state="connected"]')).toBeNull();
  flushSync(() => row.querySelector("strong")!.click());
  expect(row.textContent).toContain("Apple ID");
  page.key(document.body, { key: "Escape" });
  page.key(document.body, { key: "Home" });
  page.key(document.body, { key: "Enter" });
  expect(row.textContent).toContain("Apple ID");
  expect(row.textContent).not.toContain("Edit mail");
});

it("keeps an unrelated CalDAV login separate from an unfinished iCloud calendar", async () => {
  await open([mail, { ...calendar, offerID: "caldav:other" }]);
  expect(page.host.querySelectorAll('[data-testid="connection"]')).toHaveLength(2);
  page.press("Connect calendar");
  expect(page.host.textContent).toContain("Apple ID");
  expect(page.host.textContent).not.toContain("New account");
});

it("keeps a calendar failure actionable beside working mail and contact sync", async () => {
  const retry = vi.fn(async () => {});
  const gmail: ConnectionItem = { ...mail, offerID: "mail:google", stateText: "Contacts off",
    actions: [{ id: "contacts-google-enable", label: "Enable contact sync", run: vi.fn() }] };
  delete gmail.Finish;
  delete gmail.finishInEdit;
  const broken: ConnectionItem = {
    ...calendar, offerID: "caldav:google", state: "reconnect", stateText: "Access expired.",
    actions: [{ id: "reconnect", label: "Sign in again", run: retry }],
  };
  const merged = mergeAccounts([gmail, broken]);
  expect(offerStatus({ id: "mail:google" }, [], merged)?.broken).toBe(0);
  expect(offerStatus({ id: "caldav:google" }, [], merged)?.broken).toBe(1);
  await open([gmail, broken]);
  const row = page.host.querySelector<HTMLElement>('[data-testid="connection"]')!;
  expect(row.textContent).toContain("Mail: Connected");
  expect(row.textContent).toContain("Calendar: Not connected");
  expect(row.textContent).toContain("Access expired.");
  expect(row.textContent).toContain("Contacts off");
  page.press("Sign in again");
  await vi.waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
});

it("offers retry for an empty calendar list and shows no success badge", async () => {
  const retry = vi.fn(async () => {});
  await open([{ ...calendar, calendarRead: { detail: "Check calendar access.", empty: true },
    actions: [{ id: "reconnect", label: "Check again", run: retry }] }]);
  expect(page.host.querySelector('[data-testid="connection-state"]')?.textContent).toBe("No calendars found");
  expect(page.host.querySelector('[data-testid="offer-state"]')?.textContent).toMatch(/^No calendars found/);
  page.press("Check again");
  await vi.waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
});
