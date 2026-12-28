// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";

const { addAccount, notify } = vi.hoisted(() => ({ addAccount: vi.fn(async (input: { email: string }) => input), notify: vi.fn() }));
vi.mock("./store.js", async (load) => ({ ...await load<typeof import("./store.js")>(), mailStore: () => ({ serverURL: () => "https://based.test", addAccount, getState: () => ({ accounts: [], availability: "ready" }), subscribe: () => () => undefined }) }));
vi.mock("../shell/print.js", () => ({ printHTML: vi.fn(async () => undefined) }));
const { AccountForm } = await import("./AccountForm.js");
const { Composer } = await import("./Composer.js");
const { printConversation } = await import("./print.js");
const { printHTML } = await import("../shell/print.js");

let view: ReturnType<typeof mountView> | undefined;
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { view?.close(); view = undefined; vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("Konto: eine Adresse bei einem anderen Anbieter nimmt weder Passwort noch Server des vorigen mit", async () => {
  view = mountView(<AccountForm onDone={() => undefined} />);
  view.type("Email address", "me@one.example");
  view.press("Continue");
  view.type("Password", "synthetic password");
  view.type("User name", "me-at-one");
  // Enter im Adressfeld, ohne es zu verlassen
  view.type("Email address", "me@two.example");
  view.key(view.field("Email address"), { key: "Enter" });
  await Promise.resolve();
  expect(addAccount).not.toHaveBeenCalled();
  expect(view.field("Password").value).toBe("");
  expect(view.field("User name").value).toBe("");
  expect(view.field("IMAP server").value).toBe("imap.two.example");
  view.type("Password", "second synthetic");
  view.press("Connect");
  await vi.waitFor(() => expect(addAccount).toHaveBeenCalledOnce());
  expect(addAccount.mock.calls[0]![0]).toMatchObject({ email: "me@two.example", password: "second synthetic", imap: { host: "imap.two.example" } });
  expect(addAccount.mock.calls[0]![0]).not.toHaveProperty("user");
});

it("Verfassen: ⌘Enter sendet nicht mitten in einer IME-Eingabe, im Link-Feld oder mit weiteren Tasten", () => {
  const send = vi.fn();
  const state = { accounts: [{ id: "a1", name: "Me", email: "me@based.test" }], sending: false,
    drafts: { new: { mode: "new", accountId: "a1", to: "lena@northwind.test", cc: "", bcc: "", subject: "Hi", text: "Hello", html: "<p>Hello</p>" } } };
  const store = { subscribe: () => () => undefined, getState: () => state, deliveryApi: () => undefined, correspondents: () => [], updateDraft: vi.fn(), send, notify } as never;
  Object.defineProperty(document, "queryCommandState", { value: () => false, configurable: true });
  Object.defineProperty(document, "queryCommandValue", { value: () => "", configurable: true });
  view = mountView(<Composer draftKey="new" store={store} onClose={() => undefined} />);
  const body = document.querySelector('[aria-label="Message"]')!;
  view.key(body, { key: "Enter", metaKey: true, isComposing: true });
  view.key(body, { key: "Enter", metaKey: true, shiftKey: true });
  flushSync(() => document.querySelector<HTMLButtonElement>('[data-testid="mail-format-link"], [data-testid="mail-format-link"] button')!.click());
  view.key(view.field("Link address"), { key: "Enter", metaKey: true });
  expect(send).not.toHaveBeenCalled();
  view.key(body, { key: "Enter", metaKey: true });
  expect(send).toHaveBeenCalledOnce();
});

it("Drucken: erlaubte Bilder kommen wie beim Lesen über den Server, nie direkt vom Absender", async () => {
  const url = "https://n.example/a.png", data = "data:image/png;base64,AAAA";
  const m = { id: "m1", html: `<p>Hello there, a long enough letter to read.</p><img src="${url}"><img src="https://n.example/other.png">`, text: "", remoteImages: true, from: { address: "n@n.example" }, to: [], cc: [], attachments: [], date: 0 };
  const fetched = new Map<string, Record<string, string>>();
  let proxy = true;
  const store = { getState: () => ({ open: { subject: "News", messages: [m] }, images: new Set(["m1"]), imageMode: "ask", fetched }), sender: () => undefined, notify,
    canFetchImages: () => proxy, fetchImages: vi.fn(async () => { fetched.set("m1", { [url]: data }); }) } as never;
  await printConversation(store);
  const sheet = vi.mocked(printHTML).mock.calls[0]![0];
  expect(sheet).toContain(`src="${data}"`);
  expect(sheet).toContain("img-src data:;");
  expect(sheet).not.toMatch(/\ssrc=["']?https?:/);
  // Älterer Server ohne den Weg: wie beim Lesen lädt das Blatt erlaubte Bilder selbst.
  proxy = false;
  await printConversation(store);
  expect(vi.mocked(printHTML).mock.calls[1]![0]).toContain("img-src data: https:;");
});
