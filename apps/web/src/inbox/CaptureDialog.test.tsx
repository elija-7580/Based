// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Eine begonnene Idee steht nach dem Ende der App wieder da, und nur bis sie gesichert oder verworfen ist.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";

const saveCapture = vi.hoisted(() => vi.fn(async () => "page-1"));
vi.mock("./capture.js", () => ({ saveCapture }));
const { CaptureDialog } = await import("./CaptureDialog.js");

let host: HTMLElement, root: Root;
const open = (initial?: { text: string }) => {
  root = createRoot(host);
  flushSync(() => root.render(<CaptureDialog inline client={{} as StoreClient} onClose={() => flushSync(() => root.render(null))} {...(initial ? { initial } : {})} />));
};
/** Die Ansicht verschwindet, ohne dass jemand gesichert oder verworfen hat. */
const gone = () => root.unmount();
const field = () => host.querySelector("textarea");
const type = (text: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
  field()!.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (label: string) => flushSync(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label))!.click());
const escape = () => flushSync(() => field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  sessionStorage.clear();
  saveCapture.mockClear();
  host = document.createElement("main");
  document.body.append(host);
});
afterEach(() => { root.unmount(); host.remove(); vi.unstubAllGlobals(); });

it("keeps an unsaved idea until it is saved or cancelled", async () => {
  open(); type("a longer idea"); gone();
  open();
  expect(field()!.value).toBe("a longer idea");
  press("Save to Inbox");
  await vi.waitFor(() => expect(field()).toBeNull());
  expect(saveCapture).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ text: "a longer idea" }));
  gone(); open();
  expect(field()!.value).toBe("");
  type("never mind"); press("Cancel");
  gone(); open();
  expect(field()!.value).toBe("");
});

it("asks before Escape drops an idea that came back", () => {
  open(); type("a longer idea"); gone();
  open(); escape();
  expect(field()!.value).toBe("a longer idea");
  escape();
  expect(field()).toBeNull();
  gone(); open();
  expect(field()!.value).toBe("");
});

it("leaves the kept idea alone when the form opens with a text of its own", () => {
  open(); type("a longer idea"); gone();
  open({ text: "https://example.com" });
  expect(field()!.value).toBe("https://example.com");
  type("https://example.com and a note"); press("Cancel");
  gone(); open();
  expect(field()!.value).toBe("a longer idea");
});
