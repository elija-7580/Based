// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { backSteps } from "../shell/backSteps.js";
import type { History } from "../shell/router.js";
import { installPhoneBack } from "./phoneBack.js";
import { emptyNoteBack } from "./noteBack.js";

let release: (() => void) | undefined;
afterEach(() => { release?.(); document.body.replaceChildren(); });

function setup() {
  document.body.innerHTML = '<button>New</button><dialog open><span hidden></span><textarea></textarea></dialog>';
  const close = vi.fn();
  const dispose = emptyNoteBack(close)(document.querySelector("span"));
  const remove = installPhoneBack({ keepOneBehind: vi.fn() } as unknown as History);
  release = () => { dispose?.(); remove(); };
  return { close, dispose, text: document.querySelector("textarea")! };
}

it("closes the empty note even if the old menu button kept focus and consumes Escape", () => {
  const { close } = setup();
  const button = document.querySelector("button")!;
  button.focus();
  button.onkeydown = e => e.stopPropagation();
  backSteps.covering()!.close();
  expect(close).toHaveBeenCalledOnce();
});

it("never discards a draft that appeared during history traversal", () => {
  const { close, text } = setup();
  const step = backSteps.covering()!;
  text.value = "Keep this";
  step.close();
  expect(close).not.toHaveBeenCalled();
});

it("does not close a menu's parent or a replacement sheet", () => {
  const { close, dispose } = setup();
  const step = backSteps.covering()!;
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  document.body.append(menu);
  step.close();
  backSteps.covering()!.close();
  expect(close).not.toHaveBeenCalled();
  menu.remove();
  dispose?.();
  step.close();
  expect(close).not.toHaveBeenCalled();
});
