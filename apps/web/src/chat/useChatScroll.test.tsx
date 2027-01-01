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

function Log({ owner, chat = "a" }: { owner?: object; chat?: string }) {
  const { messages, away } = useChatScroll(chat, true, false, ITEMS, true, owner);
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

test("docking restores the reading position after reflow, only in the same workspace and conversation", () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  const owner = {};
  flushSync(() => root.render(<Log key="panel" owner={owner} />));
  top = 300;
  flushSync(() => log().dispatchEvent(new Event("scroll")));
  width.mockReturnValue(900);
  height = 1600;
  flushSync(() => root.render(<Log key="page" owner={owner} />));
  expect(top).toBe(600);
  expect(log().dataset.away).toBe("true");
  flushSync(() => root.render(<Log key="other" owner={owner} chat="b" />));
  expect(top).toBe(1200);
  flushSync(() => root.render(<Log key="back" owner={owner} />));
  expect(top).toBe(600);
  flushSync(() => root.render(<Log key="workspace" owner={{}} />));
  expect(top).toBe(1200);
});

test("returning after a late answer keeps the same line at the same width", () => {
  const owner = {};
  flushSync(() => root.render(<Log owner={owner} />));
  top = 300;
  flushSync(() => log().dispatchEvent(new Event("scroll")));
  flushSync(() => root.render(null));
  height = 1600;
  top = 0;
  flushSync(() => root.render(<Log owner={owner} />));
  expect(top).toBe(300);
  expect(log().dataset.away).toBe("true");
});
