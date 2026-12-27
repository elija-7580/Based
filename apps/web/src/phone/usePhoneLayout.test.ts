// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { followKeyboard } from "./usePhoneLayout.js";

it("wer gezoomt aufhört zu schreiben, bekommt den ganzen Schirm zurück (P1-028)", async () => {
  const root = document.documentElement, frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const view = Object.assign(new EventTarget(), { scale: 1, height: 400, offsetTop: 0 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: view });
  document.body.innerHTML = `<input>`;
  const stop = followKeyboard(window), field = document.querySelector("input")!;
  try {
    field.focus();
    await frame();
    expect(root.style.getPropertyValue("--phone-height")).toBe("400px");
    view.scale = 2;
    view.height = 200;
    view.dispatchEvent(new Event("resize"));
    await frame();
    expect(root.style.getPropertyValue("--phone-height")).toBe("400px");
    field.blur();
    await frame();
    expect(root.hasAttribute("data-phone-typing")).toBe(false);
    for (const key of ["--phone-height", "--phone-viewport", "--phone-pan"]) expect(root.style.getPropertyValue(key)).toBe("");
  } finally { stop(); Reflect.deleteProperty(window, "visualViewport"); }
});
