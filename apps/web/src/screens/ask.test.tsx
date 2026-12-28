// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Rückfrage an Ort und Stelle: Was den Knopf darunter noch einmal trifft, beantwortet die Frage nicht.
import { ASK_SETTLE_MS, BasedAsk, BasedButton } from "@based/ui/astryx";
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const deed = vi.fn();
function Row() {
  const [asking, setAsking] = useState(false);
  return asking ? <BasedAsk label="Delete forever" onConfirm={deed} onCancel={() => setAsking(false)} />
    : <BasedButton label="Delete…" onClick={() => setAsking(true)} />;
}
let root: Root;
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const click = (label: string) => flushSync(() => button(label)!.click());
const settle = () => flushSync(() => vi.advanceTimersByTime(ASK_SETTLE_MS));
beforeEach(() => {
  vi.useFakeTimers();
  deed.mockClear();
  root = createRoot(document.body.appendChild(document.createElement("main")));
  flushSync(() => root.render(<Row />));
  click("Delete…");
});
afterEach(() => { flushSync(() => root.unmount()); document.body.replaceChildren(); vi.useRealTimers(); });

it("legt den Fokus auf die Absage", () => { expect(document.activeElement).toBe(button("Cancel")); });

it("nimmt die zweite Hälfte eines Doppeltipps nicht an, danach schon", () => {
  click("Delete forever");
  click("Cancel");
  expect(deed).not.toHaveBeenCalled();
  expect(button("Delete forever")).toBeDefined();
  settle();
  click("Delete forever");
  expect(deed).toHaveBeenCalledOnce();
});

it("verwirft ein gehaltenes Enter auch später, ein neues gilt", () => {
  settle();
  const press = (repeat: boolean) => button("Delete forever")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true }));
  expect(press(true)).toBe(false);
  expect(press(false)).toBe(true);
});

it("Escape sagt ab", () => {
  flushSync(() => { button("Cancel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(button("Delete…")).toBeDefined();
  expect(deed).not.toHaveBeenCalled();
});
