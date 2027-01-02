// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { composing } from "../shell/composing.js";

export function isTalkKey(e: KeyboardEvent) {
  return (e.metaKey !== e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "Space" && !e.defaultPrevented && !composing(e);
}

// Only the visible conversation in this workspace can receive a press. While it loads,
// keep one short-lived request. No recording can be resumed by restoring a tab.
const controls = new WeakMap<object, () => void>();
const waiting = new WeakMap<object, () => void>();

export function askToTalk(client: object, open: () => void) {
  if (document.hidden) return;
  if (waiting.has(client)) return waiting.get(client)?.();
  const toggle = controls.get(client);
  if (toggle) return toggle();
  // A held shortcut must not cancel the first press. A deliberate second press
  // reaches this function via the dock and withdraws the pending request.
  const keydown = (event: KeyboardEvent) => {
    if (!isTalkKey(event) && !["Meta", "Control", "Shift"].includes(event.key)) clear();
  };
  const clear = () => {
    clearTimeout(timer);
    waiting.delete(client);
    document.removeEventListener("visibilitychange", clear);
    document.removeEventListener("pointerdown", clear, true);
    document.removeEventListener("keydown", keydown, true);
    window.removeEventListener("blur", clear);
    window.removeEventListener("pagehide", clear);
  };
  const timer = setTimeout(clear, 3500);
  waiting.set(client, clear);
  document.addEventListener("visibilitychange", clear);
  document.addEventListener("pointerdown", clear, true);
  document.addEventListener("keydown", keydown, true);
  window.addEventListener("blur", clear);
  window.addEventListener("pagehide", clear);
  open();
}

export function listenForTalk(client: object, toggle: () => void) {
  controls.set(client, toggle);
  // Let the initial setup effects (including Strict Mode's second mount) finish first.
  queueMicrotask(() => {
    if (!waiting.has(client) || controls.get(client) !== toggle) return;
    waiting.get(client)?.();
    if (!document.hidden) toggle();
  });
  return () => { if (controls.get(client) === toggle) controls.delete(client); };
}
