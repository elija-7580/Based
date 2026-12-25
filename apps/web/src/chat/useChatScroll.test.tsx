// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useChatScroll } from "./useChatScroll.js";

// jsdom kennt kein Layout: Höhe und Rollstand stehen hier fest, das scroll-Ereignis und der ResizeObserver kommen von Hand,
// weil es auf ihre Reihenfolge ankommt.
let height = 1000, top = 0, resized: (() => void)[] = [], root: Root;
const VIEW = 400;
const log = () => document.querySelector<HTMLElement>("[role=log]")!;
const grow = () => { for (const run of [...resized]) run(); };

function Log() {
  const { messages, away } = useChatScroll("a", true, false, ITEMS, true);
  return <section ref={messages} role="log" data-away={away || undefined}><p /></section>;
}
const ITEMS = [{ kind: "user" }];

beforeEach(() => {
  height = 1000; top = 0; resized = [];
  vi.stubGlobal("ResizeObserver", class { constructor(private run: () => void) {} observe() { resized.push(this.run); } disconnect() { resized = resized.filter((r) => r !== this.run); } });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => VIEW);
  vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(() => top);
  vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((v) => { top = Math.max(0, Math.min(v, height - VIEW)); });
  const host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
  flushSync(() => root.render(<Log />));
});
afterEach(() => { flushSync(() => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test("wächst die Freigabe, bevor das eigene Rollen gemeldet ist, bleibt der Chat am Ende", () => {
  expect(top).toBe(600);
  height = 1200; // die Karte wächst, dann erst kommt das Ereignis zum Rollen von eben
  flushSync(() => log().dispatchEvent(new Event("scroll")));
  grow();
  expect(top).toBe(800);
  expect(log().dataset.away).toBeUndefined();
});

test("wer selbst nach oben rollt, bleibt dort, auch wenn die Karte wächst", () => {
  top = 300;
  flushSync(() => log().dispatchEvent(new Event("scroll")));
  height = 1200;
  flushSync(grow);
  expect(top).toBe(300);
  expect(log().dataset.away).toBe("true");
});
