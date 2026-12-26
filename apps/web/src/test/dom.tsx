// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kleine Hände für Unit-Tests mit jsdom: eine Ansicht zeichnen, tippen, drücken.
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

export function mountView(first: ReactNode) {
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const render = (node: ReactNode) => flushSync(() => root.render(node));
  render(first);
  const all = <T extends Element>(selector: string) => [...document.querySelectorAll<T>(selector)];
  const maybeField = (label: string) => {
    const el = all<HTMLLabelElement>("label").find((l) => l.textContent?.trim().startsWith(label));
    return el ? document.getElementById(el.htmlFor) as HTMLInputElement | null : null;
  };
  const field = (label: string) => {
    const el = maybeField(label);
    if (!el) throw new Error(`No field “${label}”`);
    return el;
  };
  const maybeButton = (label: string | RegExp) => all<HTMLButtonElement>("button").find((b) => typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? ""));
  return {
    host, render, field, maybeField, maybeButton,
    type: (label: string, value: string) => {
      const el = field(label);
      flushSync(() => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    press: (label: string | RegExp) => {
      const el = maybeButton(label);
      if (!el) throw new Error(`No button “${String(label)}”`);
      flushSync(() => el.click());
    },
    key: (el: Element, init: KeyboardEventInit) => flushSync(() => { el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }),
    close: () => { root.unmount(); host.remove(); },
  };
}
