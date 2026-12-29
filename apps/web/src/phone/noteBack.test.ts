// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { backSteps } from "../shell/backSteps.js";
import type { History } from "../shell/router.js";
import { installPhoneBack } from "./phoneBack.js";
import { emptyNoteBack } from "./noteBack.js";

let release: (() => void) | undefined;
afterEach(() => { vi.useRealTimers(); release?.(); document.body.replaceChildren(); });

function setup() {
  document.body.innerHTML = '<button>New</button><dialog open><span hidden></span><textarea></textarea></dialog>';
  const close = vi.fn();
  const dispose = emptyNoteBack(close)(document.querySelector("span"));
  const remove = installPhoneBack({ keepOneBehind: vi.fn() } as unknown as History);
  release = () => { dispose?.(); remove(); };
  return { close, dispose, remove, text: document.querySelector("textarea")! };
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

// jsdom does not lay out the sheet. Only a drawn dialog counts as opening,
// so a hidden confirmation waiting in the DOM never captures Back.
function drawnDialog() {
  const dialog = document.querySelector("dialog")!;
  dialog.setAttribute("aria-modal", "true");
  Object.defineProperty(dialog, "getClientRects", { value: () => [new DOMRect(0, 0, 320, 480)] });
  return dialog;
}

it("ignores an undrawn modal waiting in the DOM", () => {
  setup();
  const dialog = document.querySelector("dialog")!;
  dialog.open = false;
  dialog.setAttribute("aria-modal", "true");
  expect(backSteps.covering()).toBeUndefined();
});

it("keeps Back on the opening empty note when the previous button consumes Escape", () => {
  vi.useFakeTimers();
  const { close } = setup();
  const button = document.querySelector("button")!;
  button.focus();
  button.onkeydown = e => e.preventDefault();
  const dialog = drawnDialog();
  dialog.open = false;
  backSteps.covering()!.close();
  expect(close).not.toHaveBeenCalled();
  dialog.open = true;
  vi.advanceTimersByTime(300);
  expect(close).toHaveBeenCalledOnce();
});

it("does not dismiss a changed draft, a new menu or another sheet during opening", () => {
  vi.useFakeTimers();
  const { close, text } = setup();
  const dialog = drawnDialog();
  for (const change of ["draft", "menu", "sheet", "detached"]) {
    dialog.open = false;
    backSteps.covering()!.close();
    dialog.open = true;
    const extra = document.createElement(change === "sheet" ? "dialog" : "div");
    if (change === "draft") text.value = "Keep";
    if (change === "menu") extra.setAttribute("role", "menu");
    if (change === "sheet") extra.setAttribute("open", "");
    document.body.append(extra);
    if (change === "detached") dialog.remove();
    vi.advanceTimersByTime(300);
    expect(close).not.toHaveBeenCalled();
    extra.remove();
    text.value = "";
  }
});

it.each(["menu", "opening note"])("cancels pending Back retries on teardown of a %s", (kind) => {
  vi.useFakeTimers();
  const { close, remove } = setup();
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  const escape = vi.fn();
  let dialog: HTMLDialogElement | undefined;
  if (kind === "menu") {
    document.body.append(menu);
    document.addEventListener("keydown", escape);
  } else {
    dialog = drawnDialog();
    dialog.open = false;
  }
  try {
    const step = backSteps.covering()!;
    step.close();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    remove();
    if (dialog) dialog.open = true;
    vi.advanceTimersByTime(500);
    expect(escape).toHaveBeenCalledTimes(kind === "menu" ? 1 : 0);
    expect(close).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally { document.removeEventListener("keydown", escape); }
});
