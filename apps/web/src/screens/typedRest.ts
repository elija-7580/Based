// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * BSD-645: Aufgefangene Zeichen in den Text dieser Seite tippen – als ein „beforeinput“, so wie der Editor echtes Tippen
 * bekommt (das Modell fügt ein und setzt die Schreibmarke dahinter). Nur solange die Schreibmarke in `body` steht: ist sie
 * inzwischen in einer anderen Seite (geteilte Ansicht), gehört ihr dieser Text nicht. `false`: nichts eingefügt.
 */
export function typeInto(body: Element | null | undefined, text: string): boolean {
  if (!body || !body.contains(document.activeElement)) return false;
  const node = window.getSelection()?.anchorNode;
  const at = node instanceof Element ? node : node?.parentElement;
  const target = at && body.contains(at) ? at : document.activeElement!;
  target.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: text, bubbles: true, cancelable: true }));
  return true;
}
