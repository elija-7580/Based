// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Ein Blatt des Webs folgt dem Finger, kommt zurück, wenn der Zug abbricht, und schließt genau einmal (Astra Pro, 26.12.2026).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installSheetDrag } from "./sheetDrag.js";

let off: () => void, sheet: HTMLDialogElement, land: (() => void)[], closed: ReturnType<typeof vi.fn>;
const settle = async () => { for (const x of land.splice(0)) x(); await Promise.resolve(); await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  land = [];
  document.body.innerHTML = `<dialog open data-testid="phone-note"><button aria-label="Close"></button><p>Text</p></dialog>`;
  sheet = document.querySelector("dialog")!;
  Object.defineProperty(sheet, "offsetHeight", { value: 600 });
  // jsdom bewegt nichts: Eine Fahrt endet, wenn der Test es sagt.
  Element.prototype.animate = vi.fn(() => ({ finished: new Promise<void>((done) => { land.push(() => done()); }), cancel: () => {} }) as unknown as Animation);
  closed = vi.fn();
  sheet.querySelector("button")!.addEventListener("click", closed as () => void);
  off = installSheetDrag();
});
afterEach(() => { off(); vi.useRealTimers(); document.body.innerHTML = ""; });

const touch = (name: string, ...ys: number[]) => {
  const e = Object.assign(new Event(name, { bubbles: true, cancelable: true }), { touches: ys.map((y, i) => ({ identifier: i, clientX: 100, clientY: y })) });
  sheet.querySelector("p")!.dispatchEvent(e);
};

it("ein zweiter Finger lässt das Blatt nicht verschoben stehen", async () => {
  touch("touchstart", 100);
  touch("touchmove", 160);
  expect(sheet.style.translate).toBe("0px 60px");
  touch("touchstart", 160, 300);
  touch("touchend");
  await settle();
  expect(sheet.style.translate).toBe("");
  expect(closed).not.toHaveBeenCalled();
});

it("ist das Blatt selbst gescrollt, gehört der Zug dem Scrollen", () => {
  sheet.scrollTop = 150;
  touch("touchstart", 100);
  touch("touchmove", 300);
  expect(sheet.style.translate).toBeFalsy();
});

it("zweimal „Close“ schließt einmal", async () => {
  const button = sheet.querySelector("button")!;
  button.click();
  button.click();
  await settle();
  // Es bleibt offen und fragt nach: Ein dritter Tipp überginge die Frage.
  button.click();
  expect(closed).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(250);
  await settle();
  button.click();
  await settle();
  expect(closed).toHaveBeenCalledTimes(2);
});

it("ein Knopf, der erst während der Fahrt kam, wird nicht gedrückt (R2-015)", async () => {
  const button = sheet.querySelector("button")!, next = button.cloneNode() as HTMLButtonElement, other = vi.fn();
  next.addEventListener("click", other);
  button.click();
  button.replaceWith(next);
  await settle();
  expect(closed).not.toHaveBeenCalled();
  expect(other).not.toHaveBeenCalled();
});
