// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Durchsicht vom 26.12.2026, mittlere Befunde, zweiter Teil: Knöpfe, die nichts taten, und Meldungen, die fehlten.
// Die Nummern stehen im Entwicklungslog.
import type { CalendarEvent } from "@based/brain/calendar";
import { useState } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";

const { EventReminders } = await import("../calendar/EventReminders.js");
const { RecipientField } = await import("../mail/RecipientField.js");
const { ReplyReviewDialog } = await import("../mail/ReplyReview.js");

let view: ReturnType<typeof mountView> | undefined;
const proto = HTMLDialogElement.prototype;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = () => {};
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
});
afterEach(() => { view?.close(); view = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

it("C06-7: zwei Termine zur selben Zeit erinnern nacheinander, keiner fehlt", async () => {
  const startMs = Date.now() + 5 * 60_000 - 5_000;
  const event = (id: string): CalendarEvent => ({ id, title: "Call " + id, startMs, endMs: startMs + 3_600_000, allDay: false, remind: 5 }) as unknown as CalendarEvent;
  const client = { subscribe: () => () => {}, getState: () => ({}), agents: async () => [event("one"), event("two")] } as unknown as StoreClient;
  view = mountView(<EventReminders client={client} enabled onOpen={() => {}} />);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Call one"));
  view.press("Open");
  expect(document.body.textContent).toContain("Call two");
});

it("C07-7: eine angefangene Adresse steht nach dem Öffnen wieder im Feld und lässt sich ergänzen", async () => {
  const seen = vi.fn();
  function Host() { const [v, set] = useState("Ann <ann@x.example>, tim"); return <RecipientField label="To" value={v} onChange={(x) => { seen(x); set(x); }} />; }
  view = mountView(<Host />);
  await vi.waitFor(() => expect(view!.host.querySelector("input")!.value).toBe("tim"));
  expect(view.host.textContent).toContain("Ann");
  const input = view.host.querySelector("input")!;
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "tim@x.example");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(seen).toHaveBeenLastCalledWith("Ann <ann@x.example>, tim@x.example");
});

it("C07-8: ein geänderter Antwortvorschlag übersteht das Schließen des Fensters", async () => {
  const account = { id: "a", name: "Me", email: "me@x.example" };
  const row = { messageId: "m1", subject: "Hi", text: "Suggested", source: "Q", date: 0, from: { address: "k@x.example" }, to: { address: "k@x.example" } };
  const state = { accounts: [account], selection: {} };
  const store = { reviewEdits: new Map(), reviewSlots: new Map(), reviewSends: new Map(), subscribe: () => () => {}, getState: () => state, mailApi: async () => ({ reviewBatch: async () => ({ rows: [row], more: false }) }) } as never;
  const open = <ReplyReviewDialog store={store} initialAccount="a" onClose={() => {}} />;
  view = mountView(open);
  const area = () => document.querySelector<HTMLTextAreaElement>("textarea")!;
  await vi.waitFor(() => expect(area().value).toBe("Suggested"));
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area(), "My own words");
    area().dispatchEvent(new Event("input", { bubbles: true }));
  });
  view.render(null);
  view.render(open);
  await vi.waitFor(() => expect(area().value).toBe("My own words"));
});
