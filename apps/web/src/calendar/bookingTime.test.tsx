// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Bleibt „Share availability“ lange offen, werden vergangene Zeiten nicht mehr weitergegeben (Astra E6-023),
// und ein angehaltener Kalender wird genannt statt „could not be checked“ (E6-024).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { BookingDialog } from "./BookingDialog.js";

const start = new Date(2027, 0, 14, 9, 50).getTime(); // Donnerstag
const copied = vi.fn(async (_: string) => {});
let view: ReturnType<typeof mountView> | undefined;
const proto = HTMLDialogElement.prototype;
beforeEach(() => {
  vi.useFakeTimers({ now: start });
  proto.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  proto.close ??= function (this: HTMLDialogElement) { this.open = false; };
  Object.defineProperty(navigator, "clipboard", { value: { writeText: copied }, configurable: true });
});
afterEach(() => { view?.close(); view = undefined; vi.useRealTimers(); copied.mockClear(); });
/** Die angebotenen Zeiten. */
const times = () => [...document.querySelectorAll("label")].map((l) => l.textContent ?? "").filter((s) => /\d\d:\d\d/.test(s));

it("nach einer Stunde fehlt die erste Zeit in der Auswahl und in der Kopie", async () => {
  view = mountView(<BookingDialog events={[]} fromMs={new Date(2027, 0, 14).getTime()} onClose={() => {}} />);
  view.press("Copy times");
  await vi.advanceTimersByTimeAsync(0);
  expect(copied.mock.calls[0]?.[0]).toContain("10:00");
  expect(times()[0]).toContain("10:00");
  await vi.advanceTimersByTimeAsync(3_600_000);
  await vi.advanceTimersByTimeAsync(100);
  expect(times()[0]).toContain("11:00");
  copied.mockClear();
  view.press(/^(Copy times|Copied)/);
  await vi.advanceTimersByTimeAsync(0);
  expect(copied.mock.calls[0]?.[0]).toBeTruthy();
  expect(copied.mock.calls[0]?.[0]).not.toContain("10:00 –");
});

it("ein angehaltener Kalender wird genannt und lässt sich hier fortsetzen", () => {
  const resume = vi.fn();
  view = mountView(<BookingDialog events={[]} fromMs={new Date(2027, 0, 14).getTime()} incomplete paused={{ names: "“Team” is", resume }} onClose={() => {}} />);
  expect(document.body.textContent).toContain("“Team” is paused");
  expect(document.body.textContent).not.toContain("could not be checked");
  view.press("Resume");
  expect(resume).toHaveBeenCalled();
});
