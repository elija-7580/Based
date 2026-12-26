// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { afterEach, expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { contactsConnectionSource, needsGoogleClient, sharedGoogleClient } from "./contactSource.js";
import { mergeAccounts } from "./model.js";
import type { ConnectionItem } from "./sources.js";

vi.mock(import("../mail/store.js"), async (original) => ({
  ...await original(), serverAccess: async () => ({ url: "https://based.test", token: "owner" }),
}));
afterEach(() => { vi.unstubAllGlobals(); });

test("three contact-only sign-ins open their own credential form without sending any data", async () => {
  const source = contactsConnectionSource();
  // Das Google-Formular fragt den Server nur, ob er schon einen Google-Client hat (GET ohne Inhalt); ältere Server: 404.
  const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", request);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    expect(source.offers().map((o) => o.name)).toEqual(["Google Contacts", "iCloud Contacts", "Infomaniak Contacts"]);
    for (const o of source.offers()) {
      flushSync(() => root.render(<o.Form key={o.id} onDone={() => {}} onCancel={() => {}} />));
      expect(host.textContent).toContain("Sync starts paused");
      expect(host.querySelector("input[type=password]")).toBeTruthy();
      expect(host.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(true);
      if (o.id === "contacts:google") {
        await vi.waitFor(() => expect(host.textContent).toContain("https://based.test/oauth/callback"));
        expect(host.textContent).toContain("People API");
      } else expect(host.textContent).toContain("App password");
    }
    expect(request.mock.calls.map(([url, init]) => [url, init?.method ?? "GET", init?.body])).toEqual([["https://based.test/contacts/v1/sources/google/client", "GET", undefined]]);
  } finally { root.unmount(); host.remove(); }
});

test("Google Contacts reuses the Google client the server already has instead of asking for it again", async () => {
  const source = contactsConnectionSource();
  vi.stubGlobal("fetch", async () => Response.json({ configured: true }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    const google = source.offers().find((o) => o.id === "contacts:google")!;
    flushSync(() => root.render(<google.Form onDone={() => {}} onCancel={() => {}} />));
    await vi.waitFor(() => expect(host.querySelector("[data-testid=contacts-google-shared]")).toBeTruthy());
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(false);
    // Ein eigener Client bleibt möglich
    const other = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Use a different Google client"))!;
    flushSync(() => other.click());
    await vi.waitFor(() => expect(host.querySelector("input[type=password]")).toBeTruthy());
    expect(host.textContent).toContain("People API");
    expect(host.querySelector<HTMLButtonElement>("button[type=submit]")?.disabled).toBe(true);
  } finally { root.unmount(); host.remove(); }
});

test("asks for a Google client only when the server has none or another one is wanted", async () => {
  expect(needsGoogleClient(true, false, false)).toBe(true);
  expect(needsGoogleClient(true, true, false)).toBe(false);
  expect(needsGoogleClient(true, true, true)).toBe(true);
  expect(needsGoogleClient(false, true, false)).toBe(false);
  expect(await sharedGoogleClient({ url: "https://s/", token: "t" }, async () => Response.json({ configured: true }))).toBe(true);
  expect(await sharedGoogleClient({ url: "https://s/", token: "t" }, async () => Response.json({ configured: "yes" }))).toBe(false);
  expect(await sharedGoogleClient({ url: "https://s/", token: "t" }, async () => new Response(null, { status: 404 }))).toBe(false);
  expect(await sharedGoogleClient({ url: "https://s/", token: "t" }, async () => { throw new TypeError("offline"); })).toBe(false);
});

test("lists paused dedicated accounts and calls the owner server only after an action", async () => {
  const source = contactsConnectionSource();
  const requests: { path: string; method: string }[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    requests.push({ path, method: init.method! });
    expect(init.headers).toMatchObject({ Authorization: "Bearer owner" });
    return Response.json({ accounts: [
      { id: "abc", name: "iCloud Contacts", provider: "icloud", enabled: false, user: "me@example.com", linked: 0 },
      { id: "existing-calendar", name: "Calendar", enabled: false, user: "me@example.com" },
    ] });
  });
  source.refresh?.();
  await vi.waitFor(() => expect(source.items()).toHaveLength(1));
  expect(requests).toEqual([{ path: "https://based.test/contacts/v1/sync", method: "GET" }]);
  const item = source.items()[0]!;
  expect(item.state).toBe("paused");
  const enable = item.actions.find((a) => a.id === "enable")!;
  expect(enable).toMatchObject({ label: "Enable sync", confirmTitle: "Enable sync for" });
  expect(enable.confirm).toContain("both directions");
  await enable.run();
  expect(requests[1]).toEqual({ path: "https://based.test/contacts/v1/sync/abc", method: "PUT" });
  expect(item.actions.find((a) => a.id === "remove")?.danger).toBe(true);
});

test("iCloud reuses the calendar login only after confirmation, never on removal", async () => {
  const source = contactsConnectionSource();
  const calls: { url: string; body?: BodyInit | null }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body });
    return Response.json({ accounts: [{ id: "cal", name: "iCloud", user: "me@example.com", enabled: false, linked: 0 }] });
  });
  const remove = vi.fn();
  const calendar: ConnectionItem = { id: "caldav:cal", name: "Apple", icon: "calendar", account: "me@example.com",
    group: "accounts", offerID: "account:icloud", state: "configured", actions: [{ id: "remove", label: "Remove", danger: true, run: remove }] };
  source.refresh?.();
  await vi.waitFor(() => expect(source.withSharedContacts(calendar).stateText).toBe("Contacts off"));
  expect(source.withSharedContacts({ ...calendar, offerID: undefined }).actions).toHaveLength(1);
  const [item] = mergeAccounts([source.withSharedContacts(calendar), {
    id: "mail:1", name: "iCloud", group: "accounts", account: calendar.account, icon: "mail", state: "connected", actions: [],
  }]);
  expect(item!.stateText).toBe("Contacts off");
  const enable = item!.actions.find(a => a.id === "contacts-enable")!;
  expect(enable.danger).toBe(true);
  expect(enable.confirm).toContain("both directions");
  await item!.actions.find(a => a.id === "remove")!.run();
  expect(remove).toHaveBeenCalledOnce();
  expect(calls).toHaveLength(1);
  await enable.run();
  expect(calls[1]).toEqual({ url: "https://based.test/contacts/v1/sync/cal", body: '{"enabled":true}' });
});

test("Gmail exposes one contact action only for the mailbox that granted access", async () => {
  const source = contactsConnectionSource();
  let enabled = false;
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "PUT") {
      expect(url).toBe("https://based.test/contacts/v1/sync/gmail-test");
      enabled = JSON.parse(String(init.body)).enabled;
      return Response.json({});
    }
    return Response.json({ accounts: [{ id: "gmail-test", gmailAccountID: "account", provider: "google",
      name: "Google Contacts", user: "me@example.com", enabled, linked: 0 }] });
  });
  vi.stubGlobal("fetch", request);
  const item: ConnectionItem = { id: "mail:account", name: "Google", icon: "mail", account: "me@example.com",
    group: "accounts", offerID: "mail:google", state: "connected", actions: [] };
  source.refresh?.();
  await vi.waitFor(() => expect(source.withSharedContacts(item).stateText).toBe("Contacts off"));
  expect(source.items()).toEqual([]);
  expect(source.withSharedContacts({ ...item, id: "mail:other" }).actions).toHaveLength(0);
  expect(source.withSharedContacts({ ...item, offerID: "account:icloud" }).actions).toHaveLength(0);
  const enable = source.withSharedContacts(item).actions[0]!;
  expect(enable.id).toBe("contacts-google-enable");
  expect(enable.danger).toBe(true);
  expect(enable.confirm).toMatch(/Google Contacts in both directions/);
  await enable.run();
  const pause = source.withSharedContacts(item).actions[0]!;
  expect(pause.id).toBe("contacts-google-pause");
  await pause.run();
  expect(enabled).toBe(false);
});
