// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Ein Formular, das beim Ende der App offen war, geht so weiter, bis es gespeichert oder verworfen ist.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForm } from "../shell/keptForm.js";
import type { StoreClient } from "../worker/client.js";
import { NewProject } from "./NewProject.js";

let host: HTMLElement, root: Root;
const agents = vi.fn(async () => ({ id: "p1" })), done = vi.fn();
const open = () => { root = createRoot(host); flushSync(() => root.render(<NewProject client={{ agents } as unknown as StoreClient} onClose={done} onOpen={done} />)); };
const again = () => { flushSync(() => undefined); root.unmount(); open(); };
const field = (kind: "input" | "textarea") => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(kind)!;
const type = (kind: "input" | "textarea", text: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field(kind)) as object, "value")!.set!.call(field(kind), text);
  field(kind).dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (label: string) => flushSync(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label))!.click());
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  sessionStorage.clear(); done.mockClear();
  host = document.body.appendChild(document.createElement("main"));
});
afterEach(() => { root.unmount(); host.remove(); vi.unstubAllGlobals(); });

it("New project goes on where it was, until it is created or cancelled", async () => {
  open(); type("input", "Garden"); type("textarea", "A longer goal");
  again();
  expect([field("input").value, field("textarea").value]).toEqual(["Garden", "A longer goal"]);
  press("Create project");
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith("p1"));
  again();
  expect([field("input").value, field("textarea").value]).toEqual(["", ""]);
  type("textarea", "never mind"); press("Cancel");
  again();
  expect(field("textarea").value).toBe("");
});

it("a kept form is only used while what it is based on is the same", () => {
  const first = keptForm("agent:a", { instructions: "old" });
  first.keep({ instructions: "old and new" });
  expect(keptForm("agent:b", { instructions: "old" }).begun).toBeUndefined();
  expect(keptForm("agent:a", { instructions: "changed elsewhere" }).begun).toBeUndefined();
  expect(keptForm("agent:a", { instructions: "old" }).begun).toEqual({ instructions: "old and new" });
  first.keep({ instructions: "old" });
  expect(keptForm("agent:a", { instructions: "old" }).begun).toBeUndefined();
});
