// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { Suspense } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { lazyView, preloadViews } from "./lazyView.js";

test("ein vorgeladener Bereich steht sofort da, ohne die leere Ladefläche", async () => {
  const load = vi.fn(async () => ({ name }: { name: string }) => <p>{name}</p>);
  const View = lazyView(load);
  await View.preload();
  await View.preload();
  const host = document.createElement("div");
  const root = createRoot(host);
  const Waiting = vi.fn(() => <i>loading</i>);
  flushSync(() => root.render(<Suspense fallback={<Waiting />}><View name="Tasks" /></Suspense>));
  expect(host.textContent).toBe("Tasks");
  expect(Waiting).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(1);
  root.unmount();
});

test("ohne Vorladen lädt der Bereich beim Öffnen und behält danach seinen Zustand", async () => {
  let mounts = 0;
  function Screen({ name }: { name: string }) { return <p ref={(el) => { if (el) mounts += 1; }}>{name}</p>; }
  const ref = Screen;
  const View = lazyView(async () => ref);
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() => root.render(<Suspense fallback="loading"><View name="A" /></Suspense>));
  expect(host.textContent).toBe("loading");
  await vi.waitFor(() => expect(host.textContent).toBe("A"));
  const shown = host.querySelector("p");
  await View.preload();
  flushSync(() => root.render(<Suspense fallback="loading"><View name="B" /></Suspense>));
  expect(host.textContent).toBe("B");
  expect(host.querySelector("p")).toBe(shown);
  expect(mounts).toBeGreaterThan(0);
  root.unmount();
});

test("ohne requestIdleCallback (WebKit) lädt alles auf einmal, mit nur dem einen Zeitgeber vom Anfang", async () => {
  expect(typeof globalThis.requestIdleCallback).toBe("undefined");
  const timers = vi.spyOn(globalThis, "setTimeout");
  // Kein Bereich wartet auf einen anderen: sonst rechnet WebKit nach jedem Stylesheet die ganze App neu.
  const order: number[] = [];
  let done!: () => void;
  const all = new Promise<void>((r) => { done = r; });
  preloadViews([0, 1, 2, 3].map((i) => ({ preload: () => { order.push(i); if (i === 3) done(); return new Promise<void>(() => undefined); } })), { delay: 0 });
  await all;
  expect(order).toEqual([0, 1, 2, 3]);
  expect(timers).toHaveBeenCalledTimes(1);
  timers.mockRestore();
});

test("vorgeladen wird erst, wenn eine Weile niemand tippt, klickt oder rollt", () => {
  vi.useFakeTimers();
  try {
    const preload = vi.fn(async () => undefined);
    const stop = preloadViews([{ preload }], { delay: 1000 });
    for (const type of ["keydown", "pointerdown", "wheel"]) {
      vi.advanceTimersByTime(900);
      dispatchEvent(new Event(type));
    }
    vi.advanceTimersByTime(900);
    expect(preload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(preload).toHaveBeenCalledTimes(1);
    // Danach hört es nicht mehr mit, und Abbrechen vorher lädt nichts.
    dispatchEvent(new Event("keydown"));
    expect(vi.getTimerCount()).toBe(0);
    stop();
    const never = vi.fn(async () => undefined);
    preloadViews([{ preload: never }], { delay: 1000 })();
    dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(5000);
    expect(never).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("vorgeladen wird nacheinander, ein Fehlschlag hält nichts auf, Abbrechen beendet es", async () => {
  const order: string[] = [];
  const good = (id: string) => ({ preload: async () => { order.push(id); } });
  const broken = lazyView<object>(async () => { order.push("broken"); throw new Error("offline"); });
  const waiting: (() => void)[] = [];
  const idle = (fn: () => void) => { waiting.push(fn); return () => undefined; };
  const stop = preloadViews([good("a"), broken, good("c"), good("d")], { delay: 0, idle });
  for (let i = 0; i < 3; i++) { await vi.waitFor(() => expect(waiting).toHaveLength(1)); waiting.pop()!(); }
  await vi.waitFor(() => expect(order).toEqual(["a", "broken", "c"]));
  stop();
  waiting.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 5));
  expect(order.slice(0, 3)).toEqual(["a", "broken", "c"]);
  expect(waiting.length).toBeLessThanOrEqual(1);
});
