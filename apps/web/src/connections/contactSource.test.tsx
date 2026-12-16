// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { afterEach, expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { contactsConnectionSource } from "./contactSource.js";

vi.mock(import("../mail/store.js"), async (original) => ({
  ...await original(), serverAccess: async () => ({ url: "https://based.test", token: "owner" }),
}));
afterEach(() => { vi.unstubAllGlobals(); });

test("three contact-only sign-ins open their own credential form without sending any data", async () => {
  const source = contactsConnectionSource();
  const request = vi.fn();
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
    expect(request).not.toHaveBeenCalled();
  } finally { root.unmount(); host.remove(); }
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
  expect(enable.confirm).toContain("both directions");
  await enable.run();
  expect(requests[1]).toEqual({ path: "https://based.test/contacts/v1/sync/abc", method: "PUT" });
  expect(item.actions.find((a) => a.id === "remove")?.danger).toBe(true);
});
