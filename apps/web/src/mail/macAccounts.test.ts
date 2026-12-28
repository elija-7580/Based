// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { MailAccount } from "@based/brain/mail";
import { afterEach, expect, it, vi } from "vitest";
import { syncConfig } from "../shell/storage.js";
import { createMailConnectionSource } from "./connectionSource.js";
import { MacMailAccounts, onlyOnMac } from "./macAccounts.js";
import type { MailStore } from "./store.js";

const account = (id: string, email: string): MailAccount => ({ id, name: email, email, user: email, imap: { host: "imap.example.org", port: 993, secure: true }, smtp: { host: "smtp.example.org", port: 465, secure: true }, state: "connected", unread: 0 });
const MAC = { url: "http://127.0.0.1:1234", token: "mac" };

/** Nur was die Klasse braucht: Konten des Based-Servers und ihr Stand. */
function store(accounts: MailAccount[], availability = "ready") {
  const state = { availability, accounts, error: undefined as string | undefined };
  const fns = new Set<() => void>();
  return { state, tell: () => { for (const f of fns) f(); }, getState: () => state, subscribe: (f: () => void) => { fns.add(f); return () => fns.delete(f); }, init: async () => undefined, serverURL: () => "https://home.example", refresh: vi.fn(async () => undefined) };
}
const make = (s: ReturnType<typeof store>) => new MacMailAccounts({ store: () => s as unknown as MailStore, local: async () => MAC, watchLocal: () => () => undefined });

afterEach(() => { vi.unstubAllGlobals(); syncConfig.set(undefined); });

it("dasselbe Postfach zählt als dasselbe Konto, gleich mit welcher Kennung", () => {
  expect(onlyOnMac([account("m1", "ann@example.org"), account("m2", "bob@example.org")], [account("s1", "Ann@example.org")]).map((a) => a.id)).toEqual(["m2"]);
});

it("ohne eigenen Server fragt niemand, und nichts erscheint", async () => {
  const fetched = vi.fn();
  vi.stubGlobal("fetch", fetched);
  const mac = make(store([]));
  await mac.refresh();
  expect(mac.getState()).toEqual([]);
  expect(fetched).not.toHaveBeenCalled();
});

it("Konto nur am Mac: steht unter Connections, und „Use on all devices“ schickt die Adresse des Servers an den Mac", async () => {
  syncConfig.set({ url: "https://home.example", token: "home" });
  const s = store([], "loading"), ann = account("m1", "ann@example.org"), calls: { url: string; init?: RequestInit | undefined }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/share")) { s.state.accounts = [account("s1", "ann@example.org")]; return Response.json({ pending: false }); }
    return Response.json({ accounts: [ann] });
  });
  const mac = make(s), source = createMailConnectionSource(() => s as unknown as MailStore, () => mac), told = vi.fn();
  const off = source.subscribe(told);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  // Solange der Server seine Konten nicht genannt hat, wird nichts behauptet.
  expect(source.items()).toEqual([]);
  s.state.availability = "ready"; s.tell();
  await vi.waitFor(() => expect(source.items().map((i) => [i.name, i.stateText, i.actions[0]!.label])).toEqual([["ann@example.org", "Only on this Mac", "Use on all devices"]]));
  expect(told).toHaveBeenCalled();
  await source.items()[0]!.actions[0]!.run();
  const share = calls.find((c) => c.url.endsWith("/share"))!;
  expect([share.url, share.init?.headers, JSON.parse(String(share.init?.body))]).toEqual([`${MAC.url}/mail/v1/accounts/m1/share`, expect.objectContaining({ Authorization: "Bearer mac" }), { url: "https://home.example", token: "home" }]);
  expect(source.items().map((i) => i.id)).toEqual(["mail:s1"]);
  off();
});

it("lehnt der Server ab, bleibt das Konto stehen und der Grund kommt an", async () => {
  syncConfig.set({ url: "https://home.example", token: "home" });
  vi.stubGlobal("fetch", async (url: string) => (url.endsWith("/share") ? Response.json({ error: "Update it and try again." }, { status: 502 }) : Response.json({ accounts: [account("m1", "ann@example.org")] })));
  const mac = make(store([]));
  await mac.refresh();
  await expect(mac.share("m1")).rejects.toThrow("Update it and try again.");
  expect(mac.getState()).toHaveLength(1);
});
