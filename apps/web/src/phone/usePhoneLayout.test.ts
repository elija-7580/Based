// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { followKeyboard, followOverlays } from "./usePhoneLayout.js";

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

it("am iPad nimmt, was den Schirm füllt, den Teil über der Tastatur ein (#680)", async () => {
  const root = document.documentElement, frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const view = Object.assign(new EventTarget(), { scale: 1.5, width: 547, height: 787, offsetTop: 0 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: view });
  Object.defineProperties(root, { clientWidth: { configurable: true, value: 547 }, clientHeight: { configurable: true, value: 787 } });
  const seen = () => ["--view-pan", "--view-height"].map((key) => root.style.getPropertyValue(key));
  const stop = followOverlays(window);
  try {
    expect(seen()).toEqual(["", ""]);
    Object.assign(view, { height: 563, offsetTop: 224 });
    view.dispatchEvent(new Event("scroll"));
    await frame();
    expect(seen()).toEqual(["224px", "563px"]);
    // Zwei Finger vergrößern: Dann rückt nichts nach.
    Object.assign(view, { width: 300, height: 400 });
    view.dispatchEvent(new Event("resize"));
    await frame();
    expect(seen()).toEqual(["", ""]);
  } finally {
    stop();
    Reflect.deleteProperty(window, "visualViewport");
    for (const key of ["clientWidth", "clientHeight"]) Reflect.deleteProperty(root, key);
  }
});
