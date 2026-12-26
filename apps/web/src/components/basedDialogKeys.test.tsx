// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// ⌘↵ gehört dem obersten Dialog, einmal je Druck und nicht, solange er beschäftigt ist.
import { BasedButton, BasedDialog, BasedEditableText } from "@based/ui/astryx";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";

let view: ReturnType<typeof mountView> | undefined, sent: string[];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
});
afterEach(() => { view?.close(); view = undefined; vi.unstubAllGlobals(); });
const settle = () => new Promise((r) => setTimeout(r, 30));
const Two = ({ inner, silent, busy }: { inner: boolean; silent?: boolean; busy?: boolean }) => <>
  <BasedDialog open onClose={() => undefined} title="Outer" busy={!!busy} onSubmit={() => sent.push("outer")}><BasedButton label="In outer" onClick={() => undefined} /></BasedDialog>
  <BasedDialog open={inner} onClose={() => undefined} title="Inner" {...(silent ? {} : { onSubmit: () => sent.push("inner") })}><BasedButton label="In inner" onClick={() => undefined} /></BasedDialog>
</>;
const press = (el: Element, more: KeyboardEventInit = {}) => view!.key(el, { key: "Enter", metaKey: true, ...more });

it("zwei Dialoge: nur der obere schickt ab, vom Knopf und ohne Fokus", async () => {
  view = mountView(<Two inner={false} />); await settle();
  press(view.maybeButton("In outer")!);
  press(document.body);
  expect(sent).toEqual(["outer", "outer"]);
  sent = [];
  view.render(<Two inner />); await settle();
  press(view.maybeButton("In inner")!);
  press(document.body);
  expect(sent).toEqual(["inner", "inner"]);
});
it("hat der obere nichts abzuschicken, geschieht auch darunter nichts", async () => {
  view = mountView(<Two inner={false} silent />); await settle();
  view.render(<Two inner silent />); await settle();
  press(view.maybeButton("In inner")!);
  press(document.body);
  expect(sent).toEqual([]);
});
it("beschäftigt oder gehalten: nicht noch einmal", async () => {
  view = mountView(<Two inner={false} />); await settle();
  const button = view.maybeButton("In outer")!;
  press(button, { repeat: true }); press(document.body, { repeat: true });
  view.render(<Two inner={false} busy />); await settle();
  press(button); press(document.body);
  expect(sent).toEqual([]);
});
it("ein leerer Wert zum Bearbeiten hat trotzdem einen Namen", () => {
  view = mountView(<BasedEditableText label="Goal" value="" onEdit={() => undefined} />);
  expect(document.querySelector(".based-editable")?.getAttribute("aria-label")).toBe("Goal");
});
