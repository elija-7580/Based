// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// E13-016 (Astra, 27.12.2026): Kam KaTeX einmal nicht, blieb jede Formel bis zum Neuladen roher Text.
import { afterEach, expect, it, vi } from "vitest";
import { loadTeX, texReady, whenTeX } from "./equation.js";

const net = vi.hoisted(() => ({ offline: true, asked: 0 }));
vi.mock("katex", () => ({ get default() { net.asked += 1; if (net.offline) throw new Error("offline"); return { renderToString: (s: string) => s }; } }));
vi.mock("katex/dist/katex.min.css", () => ({}));
afterEach(() => { vi.useRealTimers(); });

it("E13-016: Formeln laden von selbst nach, und wer weg ist, wird nicht mehr gerufen", async () => {
  vi.useFakeTimers();
  await expect(loadTeX()).rejects.toThrow("offline");
  const ready = vi.fn(), gone = vi.fn();
  whenTeX(ready);
  whenTeX(gone)();
  await vi.advanceTimersByTimeAsync(100);
  expect(ready).not.toHaveBeenCalled();
  net.offline = false;
  await vi.advanceTimersByTimeAsync(2100);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  expect(texReady()).toBe(true);
  expect(gone).not.toHaveBeenCalled();
});
