// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StoreClient, type ShellNotice } from "../worker/client.js";
import { Notice } from "./Notice.js";

/** Länger, als ein gewöhnlicher Hinweis steht. */
const LONG_MS = 60_000;
let root: Root;
/** Was der Browser meldet, wenn sich die Höhe des Hinweises ändert. */
let resized: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class {
    constructor(seen: () => void) { resized = seen; }
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);
const show = (notice: ShellNotice) => {
  const dismiss = vi.fn(), open = vi.fn();
  act(() => root.render(<Notice notice={notice} onDismiss={dismiss} onOpen={open} />));
  return { dismiss, open };
};

describe("Hinweis, der eine Seite nennt (#1011)", () => {
  it("bleibt stehen, und „Open“ öffnet die Seite und schließt ihn", () => {
    const { dismiss, open } = show({ id: 1, message: "Your version is on the page “Recovered: Amount: 6”.", lasting: true, page: "P1" });
    act(() => vi.advanceTimersByTime(LONG_MS));
    expect(dismiss).not.toHaveBeenCalled();
    act(() => button("Open")!.click());
    expect([open.mock.calls, dismiss.mock.calls.length]).toEqual([[["P1"]], 1]);
  });

  it("ohne Seite gibt es kein „Open“, und er geht nach acht Sekunden", () => {
    const { dismiss } = show({ id: 1, message: "“Agent Brain” stays." });
    expect(button("Open")).toBeUndefined();
    act(() => vi.advanceTimersByTime(8_000));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});

describe("Meldung mit „Undo“ am Telefon, solange der Hinweis steht", () => {
  const room = () => document.documentElement.style.getPropertyValue("--notice-room");

  it("bekommt genau so viel Abstand, wie der Hinweis hoch ist, und danach keinen mehr", () => {
    let height = 96;
    const spy = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => height);
    show({ id: 1, message: "Your version is on the page “Recovered: Amount: 6”.", lasting: true, page: "P1" });
    const first = room();
    height = 140;
    act(() => resized());
    const turned = room();
    act(() => root.render(<Notice notice={undefined} onDismiss={() => {}} onOpen={() => {}} />));
    spy.mockRestore();
    expect([first, turned, room()]).toEqual(["96px", "140px", ""]);
  });
});

describe("Mehrere Hinweise", () => {
  const client = () => new StoreClient({ postMessage() {}, addEventListener() {}, removeEventListener() {} });
  const shown = (c: StoreClient) => c.getState().notice?.message;

  it("ein neuer verdrängt keinen, der eine Seite nennt: Der kommt danach wieder", () => {
    const c = client();
    c.showNotice("first page", "P1");
    c.showNotice("second page", "P2");
    c.showNotice("Could not copy.");
    expect(shown(c)).toBe("Could not copy.");
    const after = [0, 1, 2].map(() => { c.dismissNotice(); return shown(c); });
    expect(after).toEqual(["second page", "first page", undefined]);
  });

  it("zur selben Seite steht nur der neueste, und Gewöhnliches ersetzt sich wie bisher", () => {
    const c = client();
    c.showNotice("old name", "P1");
    c.showNotice("new name", "P1");
    c.showNotice("one");
    c.showNotice("two");
    expect(shown(c)).toBe("two");
    c.dismissNotice();
    expect(shown(c)).toBe("new name");
    c.dismissNotice();
    expect(c.getState().notice).toBeUndefined();
  });
});
