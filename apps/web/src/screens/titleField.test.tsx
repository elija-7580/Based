// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { anyDirtyDraft, confirmLeave } from "../shell/draftGuard.js";
import { prompts } from "../shell/prompts.js";
import { installSafeReload, safeReload } from "../shell/safeReload.js";
import { later } from "../shell/testDom.js";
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

/** Der Store lehnt den getippten Titel ab. */
async function rejected(title = "Alpha", typed = "Alpha two") {
  const p = page(title);
  p.rename.mockResolvedValueOnce(false);
  p.field.focus();
  p.type(typed);
  await vi.waitFor(() => expect(host.querySelector("[role=alert]")?.textContent).toContain("Title not saved"));
  return p;
}

it("#978: ein abgelehnter Titel ist ein offener Entwurf, „Save“ schreibt ihn über den jetzigen", async () => {
  const p = await rejected();
  p.show("Renamed elsewhere");
  expect(anyDirtyDraft()).toBe(true);
  const asked: string[] = [];
  expect(await confirmLeave(undefined, async (text) => { asked.push(text); return "ok"; })).toBe(true);
  expect(asked).toEqual([expect.stringContaining("“Alpha two”")]);
  expect(p.rename).toHaveBeenLastCalledWith("Alpha two", "Renamed elsewhere");
  expect(anyDirtyDraft()).toBe(false);
  await vi.waitFor(() => expect(host.querySelector("[role=alert]")).toBeNull());
});

it("#978: wieder abgelehnt bleibt er offen, „Discard“ nimmt den gespeicherten", async () => {
  const p = await rejected();
  p.rename.mockResolvedValueOnce(false);
  expect(await confirmLeave(undefined, async () => "ok")).toBe(false);
  expect(anyDirtyDraft()).toBe(true);
  expect(await confirmLeave(undefined, async () => "alt")).toBe(true);
  expect(anyDirtyDraft()).toBe(false);
  await vi.waitFor(() => expect(p.field.value).toBe("Alpha"));
});

it("#978: lehnt der Store erst während des Neuladens ab, fragt es nach", async () => {
  const p = page("Alpha"), reply = later<boolean>(), reload = vi.fn();
  p.rename.mockReturnValueOnce(reply.promise);
  installSafeReload({ confirm: () => confirmLeave(), flush: () => reply.promise, onlyHere: () => false, unsaved: anyDirtyDraft });
  p.field.focus();
  p.type("Alpha two");
  const done = safeReload({ reload });
  reply.resolve(false);
  await vi.waitFor(() => expect(reload.mock.calls.length || prompts.current()).toBeTruthy());
  expect(reload).not.toHaveBeenCalled();
  prompts.settle(prompts.current()!.id, false);
  await done;
  expect(p.field.value).toBe("Alpha two");
});
