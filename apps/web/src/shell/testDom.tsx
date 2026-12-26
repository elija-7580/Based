// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Nur für Unit-Tests (jsdom): eine Komponente im echten Dokument, bedient über Beschriftungen wie von Hand.
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

export function mount(first: ReactNode) {
  const dialog = HTMLDialogElement.prototype;
  // jsdom kennt keine Dialoge und kein Rollen.
  dialog.showModal = function () { this.open = true; };
  dialog.close = function () { this.open = false; };
  Element.prototype.scrollIntoView ??= () => {};
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const render = (node: ReactNode) => flushSync(() => root.render(node));
  render(first);
  const name = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button, [role=menuitem]")].filter((el) => name(el) === label).at(-1);
  const field = (label: string) => {
    const el = [...document.querySelectorAll("label")].filter((l) => l.textContent?.trim().startsWith(label)).at(-1);
    return el ? document.getElementById(el.htmlFor) as HTMLInputElement | null ?? undefined : undefined;
  };
  return {
    host, render, button, field,
    text: () => document.body.textContent ?? "",
    press(label: string) {
      const el = button(label);
      if (!el) throw new Error(`No button “${label}”`);
      flushSync(() => el.click());
    },
    type(label: string, value: string) {
      const el = field(label);
      if (!el) throw new Error(`No field “${label}”`);
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    unmount() { flushSync(() => root.unmount()); host.remove(); },
  };
}

/** Ein Versprechen, das der Test selbst einlöst (Reihenfolge von Antworten). */
export function later<T>() {
  let resolve!: (value: T) => void, reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
/** Alles, was schon beantwortet ist, ankommen lassen. */
export async function settle() {
  // In Runden statt einer festen Wartezeit: Auf einer vollen Maschine kommt React sonst nicht rechtzeitig dran.
  for (let i = 0; i < 12; i++) await new Promise<void>((r) => setTimeout(r, 2));
}
