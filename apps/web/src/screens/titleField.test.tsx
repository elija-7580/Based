// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { TitleField } from "./PageView.js";

let root: Root, host: HTMLElement;
afterEach(() => { flushSync(() => root.unmount()); document.body.replaceChildren(); });

/** Titel über dem Text einer Seite; `body` hört, was Enter dem Text übergibt. */
function page(title: string) {
  host = document.body.appendChild(document.createElement("main"));
  host.className = "page";
  host.innerHTML = '<header></header><div class="page-body"><div class="bx2-editor"></div></div>';
  root = createRoot(host.querySelector("header")!);
  const rename = vi.fn(async () => true), body = vi.fn((e: Event) => e.preventDefault());
  host.querySelector(".bx2-editor")!.addEventListener("bx:focus", body);
  const show = (t: string) => flushSync(() => root.render(<TitleField loading={false} id="p" title={t} readOnly={false} onRename={rename} />));
  show(title);
  const field = host.querySelector("textarea")!;
  const type = (v: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, v);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const enter = (at: number) => { field.setSelectionRange(at, at); flushSync(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); };
  return { show, field, type, enter, rename, given: () => (body.mock.calls.at(-1)![0] as CustomEvent<{ title?: unknown }>).detail };
}

it("R8-005: Enter im getippten Titel überschreibt keinen, den inzwischen jemand anderes vergeben hat", () => {
  const p = page("Alpha Beta");
  p.field.focus();
  p.type("Alpha Beta two");
  p.show("Alpha Beta two");
  p.show("New name");
  p.rename.mockClear();
  p.enter(5);
  expect(p.given().title).toBeUndefined();
  expect(p.rename).not.toHaveBeenCalled();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Title not saved");
});

it("teilt den eigenen Titel, auch wenn die Bestätigung noch hinterherläuft", () => {
  const p = page("Alpha");
  p.field.focus();
  p.type("Alpha B");
  p.type("Alpha Be");
  p.show("Alpha B");
  p.enter(5);
  expect(p.given().title).toEqual({ full: "Alpha Be", before: "Alpha" });
  expect(host.querySelector("[role=alert]")).toBeNull();
});
