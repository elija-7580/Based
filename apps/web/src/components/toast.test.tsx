// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { BasedToast } from "@based/ui/astryx";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("eine neue Meldung bekommt ihre eigenen vier Sekunden, auch wenn die alte noch steht", () => {
  const root = createRoot(document.body.appendChild(document.createElement("div"))), close = vi.fn();
  const show = (text: string) => act(() => root.render(<BasedToast open onClose={close}>{text}</BasedToast>));
  show("Mail connected");
  act(() => vi.advanceTimersByTime(3900));
  show("The server did not accept the token.");
  act(() => vi.advanceTimersByTime(3900));
  expect(close).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(200));
  expect(close).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});
