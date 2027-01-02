// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { GuestLeftText } from "./GuestLeftText.js";

it("the text a guest kept is there to read and select, next to the way to copy it (#978)", () => {
  const leave = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() => root.render(<GuestLeftText left={{ text: "half a\nsentence", leave }} />));
  const alert = host.querySelector("[role=alert]")!;
  expect(alert.textContent).toContain("this text wasn’t sent");
  const text = host.querySelector<HTMLElement>("pre")!;
  expect(text.textContent).toBe("half a\nsentence");
  expect([text.tabIndex, text.getAttribute("aria-label")]).toEqual([0, "Text that wasn’t sent"]);
  // Die Vorlesehilfe sagt den Satz an, nicht den ganzen Text.
  expect(alert.contains(text)).toBe(false);
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy and reload…")!;
  button.click();
  expect(leave).toHaveBeenCalledOnce();
  root.unmount();
});
