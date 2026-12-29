// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DictationMeter } from "./DictationMeter.js";

it("moves with the already open microphone, counts time, and closes only its observer", () => {
  const host = document.createElement("main"), root = createRoot(host);
  const close = vi.fn(async () => undefined), connect = vi.fn();
  const stream = {} as MediaStream, source = vi.fn(() => ({ connect }));
  let volume = 0, draw!: FrameRequestCallback;
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { draw = fn; return 42; });
  const cancel = vi.fn();
  vi.stubGlobal("cancelAnimationFrame", cancel);
  vi.stubGlobal("AudioContext", class {
    state = "running";
    createMediaStreamSource = source;
    createAnalyser = () => ({ getFloatTimeDomainData: (array: Float32Array) => array.fill(volume) });
    close = close;
  });
  try {
    flushSync(() => root.render(<DictationMeter since={Date.now()} stream={stream} />));
    expect(source).toHaveBeenCalledExactlyOnceWith(stream);
    expect(connect).toHaveBeenCalledOnce();
    draw(100);
    const bar = host.querySelector<HTMLElement>(".dictation-wave i:last-child")!;
    expect(bar.style.transform).toBe("scaleY(0.14)");
    volume = 0.25;
    draw(200);
    expect(bar.style.transform).toBe("scaleY(1)");
    flushSync(() => vi.advanceTimersByTime(2000));
    expect(host.querySelector("time")?.textContent).toBe("0:02 / 15:00");
  } finally {
    root.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
  expect(cancel).toHaveBeenCalledWith(42);
  expect(close).toHaveBeenCalledOnce();
});

it("respects reduced motion without opening an analyzer", () => {
  const host = document.createElement("main"), root = createRoot(host);
  const open = vi.fn();
  vi.stubGlobal("AudioContext", open);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  try {
    flushSync(() => root.render(<DictationMeter since={Date.now()} stream={{} as MediaStream} />));
    expect(open).not.toHaveBeenCalled();
    expect(host.querySelector("time")).toBeTruthy();
    expect(host.querySelector("[data-live]")).toBeNull();
  } finally {
    root.unmount();
    vi.unstubAllGlobals();
  }
});
