// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { look, paint, painted } from "./nativePaint.js";

it("weiß auch bei hundert Bildern von jedem, was daraus wurde: Die Seite zeichnet sich nicht ohne Ende neu", async () => {
  const sources = Array.from({ length: 100 }, (_, i) => `paint:none:light:${i}`);
  let again = 0;
  await Promise.all(sources.map((s) => { expect(painted(s, () => again++)).toBeUndefined(); return paint(s); }));
  await Promise.resolve();
  expect(again).toBe(100);
  expect(sources.every((s) => "error" in (painted(s, () => again++) ?? {}))).toBe(true);
  expect(again).toBe(100);
});

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); delete document.documentElement.dataset.theme; });

it("versucht nach einer Weile noch einmal, was nicht zu zeichnen war (Astra Pro P7-036)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const source = "paint:none:light:again", then = vi.fn();
  await paint(source);
  expect(painted(source, then)).toHaveProperty("error");
  await Promise.resolve();
  expect(then).not.toHaveBeenCalled();
  vi.setSystemTime(Date.now() + 31_000);
  // Bis die Antwort da ist, bleibt stehen, was man wusste.
  expect(painted(source, then)).toHaveProperty("error");
  await vi.waitFor(() => expect(then).toHaveBeenCalledTimes(1));
  expect(painted(source, then)).toHaveProperty("error");
});

it("behält kein Bild, das in den Farben des anderen Modus gemalt wurde (Astra Pro P7-035)", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ scale: () => undefined, fillRect: () => undefined } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AA");
  document.documentElement.dataset.theme = "light";
  const source = `paint:cover:${look()}:var(--ink)`, first = paint(source);
  document.documentElement.dataset.theme = "dark";
  expect(await first).toHaveProperty("error");
  document.documentElement.dataset.theme = "light";
  expect(await paint(source)).toEqual({ size: [400, 200], png: "AA" });
});
