// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * BSD-645: Aufgefangene Zeichen in den Text dieser Seite tippen – als ein „beforeinput“, so wie der Editor echtes Tippen
 * bekommt (das Modell fügt ein und setzt die Schreibmarke dahinter). Nur solange die Schreibmarke in `body` steht: ist sie
 * inzwischen in einer anderen Seite (geteilte Ansicht), gehört ihr dieser Text nicht. `false`: nichts eingefügt.
 */
export function typeInto(body: Element | null | undefined, text: string): boolean {
  return into(body, { inputType: "insertText", data: text });
}

/**
 * Setzt `typed.body` ein, Zeile für Zeile. Das Modell nimmt Text und Enter sofort an, die Schreibmarke folgt erst mit dem
 * nächsten Bild: Davor träfe das Enter die alte Stelle. Was in dieser Zeit noch dazukommt, wächst hinten an und kommt mit.
 * `done` läuft genau einmal am Ende.
 */
export function typeLines(body: Element | null | undefined, typed: { body?: string }, done: () => void, through: <T>(run: () => T) => T = (run) => run()): void {
  let drawn = () => true, tries = 0;
  const step = (): void => {
    if (!drawn() && ++tries < 60) return void requestAnimationFrame(step);
    tries = 0;
    const rest = typed.body ?? "", end = rest.indexOf("\n"), text = end < 0 ? rest : rest.slice(0, end), at = line(), before = at?.textContent;
    if (!rest) return done();
    if (text) {
      if (!through(() => typeInto(body, text))) return done();
      typed.body = rest.slice(text.length);
      drawn = () => line() !== at || line()?.textContent !== before;
    } else {
      if (!through(() => into(body, { inputType: "insertParagraph" }))) return done();
      typed.body = rest.slice(1);
      drawn = () => line() !== at;
    }
    requestAnimationFrame(step);
  };
  step();
}

/** Die Zeile mit der Schreibmarke. */
const line = () => { const node = window.getSelection()?.anchorNode; return (node instanceof Element ? node : node?.parentElement)?.closest("[data-editable-id]"); };

function into(body: Element | null | undefined, input: InputEventInit): boolean {
  if (!body || !body.contains(document.activeElement)) return false;
  const node = window.getSelection()?.anchorNode;
  const at = node instanceof Element ? node : node?.parentElement;
  const target = at && body.contains(at) ? at : document.activeElement!;
  target.dispatchEvent(new InputEvent("beforeinput", { ...input, bubbles: true, cancelable: true }));
  return true;
}
