// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { History } from "../shell/router.js";
import { PhoneGestures } from "./PhoneGestures.js";

const release = vi.fn();
vi.mock("../mobile/nativeBars.js", () => ({ barsPort: () => ({}) }));
vi.mock("../mobile/nativeFeel.js", () => ({ installFeel: () => () => undefined }));
vi.mock("./sheetDrag.js", () => ({ installSheetDrag: () => () => undefined }));
vi.mock("./pageSlide.js", () => ({ installPageSlide: () => ({ grab: () => true, move: () => undefined, release, still: () => undefined, stop: () => undefined }) }));

let root: Root;
const at = (type: string, x: number, time: number) => {
  const touch = { clientX: x, clientY: 300, identifier: 1 }, event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "timeStamp", { value: time });
  document.querySelector(".panel p")!.dispatchEvent(Object.assign(event, { touches: type === "touchend" ? [] : [touch], changedTouches: [touch] }));
};
beforeEach(() => {
  document.body.innerHTML = `<div class="shell" data-phone><div class="panel"><p>Text</p></div><div id="host"></div></div>`;
  document.getSelection()?.removeAllRanges();
  release.mockReset();
  root = createRoot(document.querySelector("#host")!);
  flushSync(() => root.render(<PhoneGestures history={{ canBack: true, subscribe: () => () => undefined } as unknown as History} onSearch={() => undefined} onCreate={undefined} quickNote={false} enabled />));
});
afterEach(() => { flushSync(() => root.unmount()); });
const pull = () => { at("touchstart", 4, 0); at("touchmove", 60, 100); at("touchmove", 700, 400); };

it("ein Zug über die Mitte führt zurück", () => {
  pull();
  at("touchend", 700, 600);
  expect(release).toHaveBeenLastCalledWith(true);
});

it("es zählt, wo der Finger losließ, und was inzwischen offen ist (P1-027)", () => {
  pull();
  at("touchend", 60, 420);
  expect(release).toHaveBeenLastCalledWith(false);
  pull();
  document.body.insertAdjacentHTML("beforeend", `<dialog open></dialog>`);
  at("touchend", 700, 600);
  expect(release).toHaveBeenLastCalledWith(false);
});
