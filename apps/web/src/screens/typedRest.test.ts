// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { typeInto, typeLines } from "./typedRest.js";

it("Vorgetipptes landet nur im Text der eigenen Seite, nicht in der Seite daneben", () => {
  document.body.innerHTML = `<div class="page"><div class="page-body"><p tabindex="0">one</p></div></div><div class="page"><div class="page-body"><p tabindex="0">two</p></div></div>`;
  const [mine, other] = [...document.querySelectorAll<HTMLElement>(".page-body")] as [HTMLElement, HTMLElement];
  const got: string[] = [];
  for (const [name, el] of [["mine", mine], ["other", other]] as const) el.addEventListener("beforeinput", (e) => got.push(`${name}:${(e as InputEvent).data}`));
  const at = (body: HTMLElement) => { const p = body.querySelector("p")!; p.focus(); getSelection()!.collapse(p.firstChild, 0); };
  at(other);
  expect(typeInto(mine, "abc")).toBe(false);
  expect(typeInto(undefined, "abc")).toBe(false);
  expect(got).toEqual([]);
  at(mine);
  expect(typeInto(mine, "abc")).toBe(true);
  expect(got).toEqual(["mine:abc"]);
});

it("mehrere vorgetippte Zeilen: Das Enter wartet, bis die Schreibmarke gezeichnet ist, und was dazukommt, kommt hinten an", () => {
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  document.body.innerHTML = `<div class="page-body"><p tabindex="0" data-editable-id="a"></p></div>`;
  const body = document.querySelector<HTMLElement>(".page-body")!, typed = { body: "one\ntwo" }, done = vi.fn(), wants: (() => void)[] = [];
  const at = (p: Element) => { (p as HTMLElement).focus(); getSelection()!.collapse(p, p.childNodes.length); };
  at(body.querySelector("p")!);
  // Wie der Editor: Das Modell nimmt es an, gezeichnet wird später.
  body.addEventListener("beforeinput", (e) => {
    const { inputType, data } = e as InputEvent, p = getSelection()!.anchorNode!.parentElement!.closest("p") ?? body.querySelector("p:last-child")!;
    wants.push(() => { if (inputType === "insertText") { p.textContent += data!; at(p); } else { const next = document.createElement("p"); next.tabIndex = 0; next.dataset.editableId = String(body.children.length); p.after(next); at(next); } });
  });
  typeLines(body, typed, done);
  for (let i = 0; i < 40 && !done.mock.calls.length; i++) {
    if (i === 3) typed.body += " more\n";
    // Jedes zweite Bild zeichnet, höchstens eine Änderung steht aus.
    expect(wants.length).toBeLessThanOrEqual(1);
    if (i % 2) wants.shift()?.();
    frames.shift()?.();
  }
  expect([...body.children].map((p) => p.textContent)).toEqual(["one", "two more", ""]);
  expect(done).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
