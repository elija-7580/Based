// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Zurück am Telefon schließt ein Blatt auch dann, wenn es schon zu sehen ist, aber noch nicht auf Tasten hört (29.12.2026).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backSteps } from "../shell/backSteps.js";
import { installPhoneBack } from "./phoneBack.js";

let off: () => void, closed: ReturnType<typeof vi.fn<() => void>>, listening: ((e: KeyboardEvent) => void)[];
const listen = (answer: () => void) => {
  const on = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); answer(); } };
  document.addEventListener("keydown", on);
  listening.push(on);
};
beforeEach(() => {
  vi.useFakeTimers();
  listening = [];
  document.body.innerHTML = `<dialog open aria-modal="true"><p>Text</p></dialog>`;
  closed = vi.fn<() => void>(() => document.querySelector("dialog")!.remove());
  off = installPhoneBack({ keepOneBehind: () => undefined } as never);
});
afterEach(() => { off(); for (const on of listening) document.removeEventListener("keydown", on); vi.useRealTimers(); });

it("closes a sheet that starts listening a moment later, and only once", () => {
  backSteps.covering()!.close();
  expect(closed).not.toHaveBeenCalled();
  listen(closed);
  vi.runAllTimers();
  expect(closed).toHaveBeenCalledTimes(1);
});

it("covers the view as soon as the sheet is drawn, but not while a dialog waits closed in the page", () => {
  const sheet = document.querySelector("dialog")!;
  sheet.removeAttribute("open");
  expect(backSteps.covering()).toBeUndefined();
  sheet.getClientRects = () => [{}] as unknown as DOMRectList;
  backSteps.covering()!.close();
  sheet.setAttribute("open", "");
  listen(closed);
  vi.runAllTimers();
  expect(closed).toHaveBeenCalledTimes(1);
});

it("does not ask again once the sheet has answered, even if it stays open", () => {
  const asks = vi.fn();
  listen(asks);
  backSteps.covering()!.close();
  vi.runAllTimers();
  expect(asks).toHaveBeenCalledTimes(1);
});

it("gives up instead of pressing forever", () => {
  const pressed = vi.fn();
  document.addEventListener("keydown", pressed);
  backSteps.covering()!.close();
  vi.runAllTimers();
  expect(pressed.mock.calls.length).toBeLessThanOrEqual(5);
  document.removeEventListener("keydown", pressed);
});
