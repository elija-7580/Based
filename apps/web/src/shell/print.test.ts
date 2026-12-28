// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

const invoke = vi.fn(async (_cmd: string, _args: unknown): Promise<void> => undefined);
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const { printHTML } = await import("./print.js");
const g = globalThis as { __TAURI_INTERNALS__?: unknown };
afterEach(() => { delete g.__TAURI_INTERNALS__; invoke.mockReset(); document.body.replaceChildren(); });

it("M302: in der Mac-App druckt die Hülle das Blatt, ohne den Rahmen, dessen print() dort nichts tut", async () => {
  g.__TAURI_INTERNALS__ = {};
  await printHTML("<p>Hi</p>", "Plan");
  expect(invoke).toHaveBeenCalledWith("print_html", { html: "<p>Hi</p>", title: "Plan" });
  expect(document.querySelector("iframe[data-based-print]")).toBeNull();
});

it("M302: geht der Dialog nicht auf, ist das ein Fehler mit Grund und kein Erfolg", async () => {
  g.__TAURI_INTERNALS__ = {};
  invoke.mockRejectedValueOnce("The print dialog didn't open.");
  await expect(printHTML("<p>Hi</p>", "Plan")).rejects.toThrow("The print dialog didn't open.");
});
