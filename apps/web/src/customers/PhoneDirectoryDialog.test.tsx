// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../mail/store.js", () => ({ serverAccess: async () => ({ url: "https://test.invalid", token: "example" }) }));
const { PhoneDirectoryDialog } = await import("./PhoneDirectoryDialog.js");

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let accounts: { id: string; name: string; user: string; enabled: boolean; linked: number }[];
let puts: string[];
beforeEach(() => {
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  puts = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") { puts.push(url); return Response.json({ ...accounts.find((a) => url.endsWith(a.id)), enabled: true }); }
    if (url.endsWith("/phone")) return Response.json({ server: "https://test.invalid", path: "/carddav/", username: "based", password: "synthetic", profile: "https://test.invalid/profile", people: 1 });
    return Response.json({ accounts });
  }));
});
afterEach(() => { Object.assign(proto, { showModal, close }); vi.unstubAllGlobals(); });

const asks = () => [...document.querySelectorAll("dialog")].findLast((d) => d.open && d.textContent?.includes("Sync Google too?"));
async function open(run: (press: (label: string, inside?: Element) => void) => Promise<void>) {
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<PhoneDirectoryDialog onClose={() => {}} onConnections={() => {}} />));
    await vi.waitFor(() => expect(document.querySelectorAll("[data-testid=phone-sync-account]")).toHaveLength(accounts.length));
    // Die Rückfragen stehen auch geschlossen im DOM: gemeint ist der Knopf der Zeile bzw. der offenen Rückfrage.
    const button = (label: string, inside: Element) => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
    await run((label, inside = [...document.querySelectorAll("[data-testid=phone-sync-account]")].at(-1)!) => flushSync(() => button(label, inside).click()));
  } finally { root.unmount(); host.remove(); }
}

it("das erste Adressbuch: ein Klick genügt", async () => {
  accounts = [{ id: "one", name: "iCloud", user: "ann@example.org", enabled: false, linked: 0 }];
  await open(async (press) => {
    press("Turn on");
    await vi.waitFor(() => expect(puts).toHaveLength(1));
  });
});

it("ein zweites Adressbuch: erst fragen, Abbrechen lädt nichts hoch", async () => {
  accounts = [{ id: "one", name: "iCloud", user: "ann@example.org", enabled: true, linked: 12 }, { id: "two", name: "Google", user: "ann@example.com", enabled: false, linked: 0 }];
  await open(async (press) => {
    press("Turn on");
    await vi.waitFor(() => expect(asks()).toBeTruthy());
    press("Cancel", asks());
    await vi.waitFor(() => expect(asks()).toBeUndefined());
    expect(puts).toEqual([]);
    press("Turn on");
    await vi.waitFor(() => expect(asks()).toBeTruthy());
    press("Turn on", asks());
    await vi.waitFor(() => expect(puts).toEqual(["https://test.invalid/contacts/v1/sync/two"]));
  });
});

it("die Knöpfe zum Hinzufügen stehen immer da, ohne Erklärung; eingeschaltete Konten schweigen ohne Befund", async () => {
  const add = () => [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "iCloud…");
  accounts = [{ id: "one", name: "iCloud", user: "ann@example.org", enabled: true, linked: 1 }];
  await open(async () => {
    expect(document.querySelector("[data-testid=phone-sync-empty]")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Choose where your contacts are|in step|Off/);
    // Die Folge des Einschaltens steht weiter da, bevor etwas hochgeladen wird
    expect(document.body.textContent).toContain("can be uploaded to each account you turn on");
    expect(add()).toBe(true);
  });
  accounts = [];
  await open(async () => {
    await vi.waitFor(() => expect(document.querySelector("[data-testid=phone-sync-empty]")).toBeTruthy());
    expect(document.body.textContent).not.toContain("Choose where your contacts are");
    expect(add()).toBe(true);
  });
});

it("die Zugangsdaten des Adressbuchs sind nur zum Lesen", async () => {
  accounts = [];
  await open(async (press) => {
    await vi.waitFor(() => expect(document.querySelector("[data-testid=phone-sync-empty]")).toBeTruthy());
    press("Without iCloud: read-only address book…", document.body);
    const inputs = () => [...document.querySelectorAll<HTMLInputElement>("[data-testid=phone-readonly] input")];
    await vi.waitFor(() => expect(inputs().map((x) => x.value)).toEqual(["test.invalid/carddav/", "based", "synthetic"]));
    expect(inputs().every((x) => x.readOnly)).toBe(true);
  });
});
