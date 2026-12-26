// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Was beim Loslassen zählt: die Stelle des Fingers in diesem Moment, und was die Zeile dann noch kann.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HOLD_MS, installHold, installRowGestures, type RowGesture } from "../src/native/rowGestures.js";

let off: (() => void)[] = [];
let under: Element | null = null;
const ran: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  ran.length = 0; under = null;
  document.body.innerHTML = `<div id="list"><div class="row" data-row-id="a"><span id="hit">A</span></div></div>`;
  document.elementFromPoint = () => under;
});
afterEach(() => { off.forEach((f) => f()); off = []; vi.useRealTimers(); });

const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
const touch = (el: Element, type: string, x: number, y = 100, id = 1) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }),
  { touches: type === "touchend" ? [] : [{ identifier: id, clientX: x, clientY: y }], changedTouches: [{ identifier: id, clientX: x, clientY: y }] }));
const swipe = (to: number, release = to) => { const hit = $("#hit"); touch(hit, "touchstart", 300); touch(hit, "touchmove", 280); touch(hit, "touchmove", to); touch(hit, "touchend", release); };
const list = (at: () => RowGesture | undefined, root = $("#list"), row = ".row") => off.push(installRowGestures(root, () => ({ row, at })));
const remove = (label = "Delete") => ({ left: { label, run: () => { ran.push(label); } } });

it("Wischen über die Schwelle führt aus, vor dem Loslassen zurückgezogen nicht", () => {
  list(() => remove());
  swipe(200, 220);
  expect(ran).toEqual([]);
  expect($(".row").dataset.swipe).toBeUndefined();
  swipe(200);
  expect(ran).toEqual(["Delete"]);
});
it("ein anderer Finger, der hochgeht, löst nichts aus", () => {
  list(() => remove());
  const hit = $("#hit");
  touch(hit, "touchstart", 300); touch(hit, "touchmove", 280); touch(hit, "touchmove", 150); touch(hit, "touchend", 150, 100, 2);
  expect(ran).toEqual([]);
});
it("die Zeile kann inzwischen etwas anderes: nichts geschieht", () => {
  let can: RowGesture = remove("Complete");
  list(() => can);
  const hit = $("#hit");
  touch(hit, "touchstart", 300); touch(hit, "touchmove", 280); touch(hit, "touchmove", 150);
  can = remove("Reopen");
  touch(hit, "touchend", 150);
  expect(ran).toEqual([]);
});
it("Liste in einer Liste: nur die innere antwortet", () => {
  document.body.innerHTML = `<div id="outer"><div class="card"><div id="list"><div class="row"><span id="hit">A</span></div></div></div></div>`;
  list(() => remove("inner"));
  list(() => remove("outer"), $("#outer"), ".card");
  swipe(150);
  expect(ran).toEqual(["inner"]);
});

const hold = (release: Element | null) => {
  const item = document.createElement("div");
  item.className = "nf-menu"; item.setAttribute("role", "menu");
  item.innerHTML = `<div data-nf-act="0">Delete</div>`;
  item.addEventListener("click", () => ran.push("clicked"));
  $("#list").addEventListener("contextmenu", () => document.body.append(item));
  off.push(installHold(document, ".row"));
  const hit = $("#hit");
  touch(hit, "touchstart", 100);
  vi.advanceTimersByTime(HOLD_MS);
  under = item.firstElementChild;
  touch(hit, "touchmove", 100, 150);
  under = release ?? under;
  touch(hit, "touchend", 100, 190);
  return item;
};
it("Halten und ziehen: auf dem Eintrag losgelassen wählt ihn", () => { hold(null); expect(ran).toEqual(["clicked"]); });
it("Halten und ziehen: daneben losgelassen wählt nichts, das Menü bleibt offen", () => {
  expect(hold(document.body).isConnected).toBe(true);
  expect(ran).toEqual([]);
});
it("langes Drücken öffnet nie das Menü der nachgerückten Zeile", () => {
  document.addEventListener("contextmenu", (e) => ran.push((e.target as Element).closest<HTMLElement>("[data-row-id]")!.dataset.rowId!), { once: true });
  off.push(installHold(document, ".row"));
  const press = () => { touch($("#hit"), "touchstart", 100); };
  press();
  $("#list").innerHTML = `<div class="row" data-row-id="b"><span id="hit">B</span></div>`;
  under = $("#hit");
  vi.advanceTimersByTime(HOLD_MS);
  expect(ran).toEqual([]);
  press();
  $("#list").innerHTML = `<div class="row" data-row-id="b"><span id="hit">B neu</span></div>`;
  under = $("#hit");
  vi.advanceTimersByTime(HOLD_MS);
  expect(ran).toEqual(["b"]);
});
