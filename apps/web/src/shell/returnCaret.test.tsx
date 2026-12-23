// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useReturnCaret } from "@based/ui/native";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Dialog({ open }: { open: boolean }) {
  useReturnCaret(open);
  return null;
}

test("nach einem Dialog steht die Schreibmarke wieder dort, wo man geschrieben hat – nicht am Anfang", async () => {
  const field = document.createElement("div");
  field.tabIndex = 0;
  // jsdom kennt isContentEditable nicht
  Object.defineProperty(field, "isContentEditable", { value: true });
  field.textContent = "hallo welt";
  const inside = document.createElement("input");
  const host = document.createElement("div");
  document.body.append(field, inside, host);
  const root = createRoot(host);
  const sel = document.getSelection()!, text = field.firstChild!;
  await act(async () => root.render(<Dialog open={false} />));
  field.focus();
  sel.collapse(text, 8);
  await act(async () => root.render(<Dialog open />));
  inside.focus();
  // So gibt der Browser den Fokus zurück: ins Feld, Marke ganz vorn
  await act(async () => root.render(<Dialog open={false} />));
  sel.collapse(text, 0);
  field.focus();
  await new Promise((r) => setTimeout(r, 20));
  expect(sel.anchorOffset).toBe(8);
  // Wer danach selbst an den Anfang geht, bleibt dort
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  sel.collapse(text, 0);
  await new Promise((r) => setTimeout(r, 300));
  expect(sel.anchorOffset).toBe(0);
  await act(async () => root.unmount());
  field.remove(); inside.remove(); host.remove();
});

test("schnell weitergetippt oder Text neu gezeichnet: die Marke steht trotzdem an der alten Stelle", async () => {
  const field = document.createElement("div");
  field.tabIndex = 0;
  Object.defineProperty(field, "isContentEditable", { value: true });
  field.textContent = "hallo welt";
  const inside = document.createElement("input"), host = document.createElement("div");
  document.body.append(field, inside, host);
  const root = createRoot(host);
  const sel = document.getSelection()!;
  const close = async () => {
    await act(async () => root.render(<Dialog open />));
    inside.focus();
    return act(async () => root.render(<Dialog open={false} />));
  };
  await act(async () => root.render(<Dialog open={false} />));
  field.focus();
  sel.collapse(field.firstChild!, 10);
  await close();
  field.focus();
  await new Promise((r) => setTimeout(r, 20));
  // WebKit setzt die Marke nach dem Fokus-Ereignis noch einmal an den Anfang; dann kommt die erste Taste
  sel.collapse(field.firstChild!, 0);
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "!", bubbles: true }));
  expect(sel.anchorOffset).toBe(10);
  await new Promise((r) => setTimeout(r, 300));

  await close();
  field.textContent = "hallo welt"; // neuer Textknoten
  sel.collapse(field, 0);
  field.focus();
  await new Promise((r) => setTimeout(r, 20));
  expect([sel.anchorNode, sel.anchorOffset]).toEqual([field.firstChild, 10]);
  await act(async () => root.unmount());
  field.remove(); inside.remove(); host.remove();
});

test("kommt der Fokus erst spät aus dem Dialog zurück, steht die Marke trotzdem an der alten Stelle", async () => {
  const field = document.createElement("div");
  field.tabIndex = 0;
  Object.defineProperty(field, "isContentEditable", { value: true });
  field.textContent = "hallo welt";
  const dialog = document.createElement("div"), inside = document.createElement("input"), host = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.append(inside);
  document.body.append(field, dialog, host);
  const root = createRoot(host);
  const sel = document.getSelection()!;
  await act(async () => root.render(<Dialog open={false} />));
  field.focus();
  sel.collapse(field.firstChild!, 10);
  await act(async () => root.render(<Dialog open />));
  inside.focus();
  await act(async () => root.render(<Dialog open={false} />));
  // WebKit auf einem beschäftigten Gerät: der Dialog blendet noch aus, der Fokus steht noch darin
  await new Promise((r) => setTimeout(r, 450));
  sel.collapse(field.firstChild!, 0);
  field.focus();
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "!", bubbles: true }));
  expect(sel.anchorOffset).toBe(10);
  await act(async () => root.unmount());
  field.remove(); dialog.remove(); host.remove();
});
