// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { ScriptedEngine } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { AiConfig } from "./aiConfig.js";
import { CompareDialog } from "./CompareDialog.js";
import type { ChatController } from "./controller.js";

function mount(local: readonly string[]) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const engine = vi.fn(async () => new ScriptedEngine({ script: [{ text: "Hi" }] }));
  const model = (name: string) => ({ ref: "compatible/" + name, kind: "compatible", model: name, usable: true });
  const config = { models: () => ["A", "B", "C"].map(model), isLocal: (m: { model: string }) => local.includes(m.model), engine } as unknown as AiConfig;
  const controller = { getState: () => ({ chatID: undefined }) } as unknown as ChatController;
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  flushSync(() => root.render(<CompareDialog config={config} controller={controller} close={() => undefined} settings={() => undefined} />));
  const field = document.querySelector("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Why?");
  flushSync(() => field.dispatchEvent(new Event("input", { bubbles: true })));
  const box = (name: RegExp) => [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find((b) => name.test(b.labels?.[0]?.textContent ?? b.getAttribute("aria-label") ?? ""));
  const send = () => flushSync(() => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Send to models"))!.click());
  return { engine, box, send, tap: (b: HTMLElement) => flushSync(() => b.click()), end: () => { root.unmount(); host.remove(); vi.unstubAllGlobals(); } };
}

it("sends to a model that may be billed only after it was ticked", () => {
  const d = mount([]);
  try {
    for (const name of ["A", "B", "C"]) expect(d.box(new RegExp("^compatible/" + name))!.checked).toBe(false);
    expect(document.body.textContent).toContain("Billed separately.");
    expect(document.body.textContent).toContain("also sets the model for what follows");
    d.send();
    d.tap(d.box(/^compatible\/A/)!);
    d.send();
    expect(d.engine).not.toHaveBeenCalled();
    d.tap(d.box(/^compatible\/C/)!);
    d.send();
    return vi.waitFor(() => expect(d.engine.mock.calls.map((c) => (c as unknown as [{ model: string }])[0].model)).toEqual(["A", "C"])).finally(d.end);
  } catch (e) { d.end(); throw e; }
});

it("local models need no consent", async () => {
  const d = mount(["A", "B", "C"]);
  try {
    expect(document.body.textContent).not.toContain("Billed separately.");
    d.send();
    await vi.waitFor(() => expect(d.engine).toHaveBeenCalledTimes(2));
  } finally { d.end(); }
});
