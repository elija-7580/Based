// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import type { MailAccount, MailApi, MailSendInput } from "@based/brain/mail";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Composer } from "./Composer.js";
import type { KeptDraft } from "./draftKeeper.js";
import { MailStore, NEW_DRAFT } from "./store.js";

afterEach(() => vi.unstubAllGlobals());

const settings = { host: "h", port: 1, secure: true };
const account = (id: string, delivery: boolean): MailAccount => ({ id, name: id, email: `${id}@x.example`, user: id, imap: settings, smtp: settings, state: "connected", unread: 0, ...(delivery ? { delivery: { pending: 0, attention: 0 } } : {}) });

async function mount(accounts: MailAccount[], kept: Record<string, KeptDraft> = {}) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const sent: MailSendInput[] = [], queued: MailSendInput[] = [];
  const api = {
    accounts: async () => accounts, folders: async () => [], threads: async () => ({ threads: [], more: false }),
    send: async (input: MailSendInput) => { sent.push(input); },
    delivery: { list: async () => [], enqueue: async ({ input }: { input: MailSendInput }) => { queued.push(input); throw new Error("not expected"); } },
  } as unknown as MailApi;
  const store = new MailStore({ api, drafts: { load: async () => kept, put: async () => undefined } });
  await store.init();
  store.compose("new");
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(<Composer draftKey={NEW_DRAFT} store={store} onClose={() => undefined} />));
  const press = () => flushSync(() => host.querySelector<HTMLElement>(".mail-composer-send button")!.click());
  return { store, host, sent, queued, press, close: () => { flushSync(() => root.unmount()); host.remove(); store.dispose(); } };
}

it("sends after a switch to an account without delayed delivery, but never sends a scheduled message at once", async () => {
  const t = await mount([account("a", true), account("b", false)]);
  try {
    expect(t.host.querySelector("[data-testid=mail-delivery]")?.textContent).toContain("10 s to undo");
    flushSync(() => t.store.updateDraft(NEW_DRAFT, { to: "ann@x.example", text: "Hi", accountId: "b", delivery: { mode: "later", day: "2099-01-01", time: "09:00" } }));
    t.press();
    expect(t.host.textContent).toContain("Scheduling unavailable");
    expect(t.sent).toEqual([]);
    flushSync(() => t.store.updateDraft(NEW_DRAFT, { delivery: undefined }));
    t.press();
    await vi.waitFor(() => expect(t.sent).toMatchObject([{ accountId: "b", to: [{ address: "ann@x.example" }] }]));
    expect(t.queued).toEqual([]);
  } finally { t.close(); }
});

it("offers From when the account of a draft is gone, also with a single account left", async () => {
  const t = await mount([account("a", true)], { new: { open: true, draft: { mode: "new", accountId: "gone", to: "ann@x.example", cc: "", bcc: "", showCc: false, subject: "", text: "Hi", initial: "" } } });
  try {
    expect(t.host.querySelector("[data-testid=mail-composer-from]")).not.toBeNull();
    t.press();
    expect(t.host.querySelector("[data-testid=mail-send-error]")?.textContent).toMatch(/Choose another one under From/);
    expect([...t.sent, ...t.queued]).toEqual([]);
  } finally { t.close(); }
});

it("stays editable while a different message goes out", async () => {
  const t = await mount([account("a", true)]);
  try {
    const locked = () => { const field = t.host.querySelector("textarea")!; return field.disabled || field.readOnly || field.getAttribute("aria-disabled") === "true"; };
    (t.store as unknown as { set(p: object): void }).set({ sending: true, sendingKey: "t1" });
    await vi.waitFor(() => expect(locked()).toBe(false));
    expect(t.host.querySelector(".mail-composer-send")?.textContent).toContain("Send");
    expect(t.host.querySelector(".mail-composer-send")?.textContent).not.toContain("Sending");
    flushSync(() => (t.store as unknown as { set(p: object): void }).set({ sendingKey: NEW_DRAFT }));
    expect(locked()).toBe(true);
    expect(t.host.querySelector(".mail-composer-send")?.textContent).toContain("Sending");
  } finally { t.close(); }
});
