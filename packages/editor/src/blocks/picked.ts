// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Was gerade markiert ist, für den Chat daneben: Text in einem Block oder ganze Blöcke. Geht der Fokus ins Eingabefeld
// des Chats, nimmt der Browser die Markierung weg; gemerkt bleibt sie, bis im Editor etwas anderes gilt oder der
// Wortlaut nicht mehr dasteht. Eingefärbt wird sie dann wie Kommentare, ohne das DOM der Textfelder zu ändern; ob man
// die Farbe sieht, entscheidet die Hülle (`data-asked`, blocks.css), denn nur sie weiß, ob der Chat den Text bekommt.
import { blocksToMarkdown, plainText, type WorkspaceStore } from "@based/core";
import { useEffect, useRef } from "react";
import { anchorAt, locateQuote, painter, rangeOf, type TextAnchor } from "./comments.js";
import type { EditorController } from "./controller.js";
import { offsetOf, selectionIn } from "./dom.js";

/** Markierter Text; ganze Blöcke als Markdown. */
export interface PickedText { blocks: readonly string[]; text: string }

/** So viel Text nimmt der Chat höchstens mit; den Rest liest er auf der Seite. */
export const PICKED_MAX = 6000;
/** Beim Aufziehen über viele Blöcke erst melden, wenn die Auswahl kurz steht. */
const SETTLE_MS = 120;

const paint = painter("based-asked");

/** Textfeld der Auswahl. Beim Lesen hat es keinen Fokus; dort zählt, wo die Auswahl beginnt. */
export function selectedField(doc: Document, editable: boolean): HTMLElement | null | undefined {
  if (editable) return doc.activeElement as HTMLElement | null;
  const sel = doc.getSelection();
  const node = sel?.rangeCount ? sel.getRangeAt(0).startContainer : undefined;
  return (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-editable-id]");
}

/** Auswahl im Feld. Beim Lesen reicht sie oft darüber hinaus (Doppelklick auf das letzte Wort); dann zählt der Teil im Feld. */
export function selectedText(field: HTMLElement, editable: boolean): { from: number; to: number } | undefined {
  if (editable) return selectionIn(field);
  const sel = field.ownerDocument.getSelection();
  if (!sel?.rangeCount) return undefined;
  const r = sel.getRangeAt(0);
  return { from: offsetOf(field, r.startContainer, r.startOffset), to: offsetOf(field, r.endContainer, r.endOffset) };
}

/**
 * Meldet das Markierte an `onPick`. Gibt „im Chat fragen“ zurück (auch ⌘J, solange hier etwas markiert ist), sonst
 * `undefined`. Ohne `onPick` läuft nichts mit.
 */
export function usePickedText(ctrl: EditorController, store: WorkspaceStore, root: HTMLElement | null, editable: boolean, onPick: ((p: PickedText | undefined) => void) | undefined, onAsk: (() => void) | undefined): (() => void) | undefined {
  const pick = useRef(onPick), ask = useRef(onAsk), settle = useRef<() => void>(undefined);
  pick.current = onPick;
  ask.current = onAsk;
  const on = !!onPick;
  useEffect(() => {
    const doc = root?.ownerDocument, win = doc?.defaultView;
    if (!root || !doc || !win || !on) return;
    const owner = {};
    let passage: TextAnchor | undefined, blocks = ctrl.selected, timer = 0, frame = 0;

    /** Steht die Markierung des Browsers noch im Editor, braucht es keine zweite Farbe. */
    const marked = () => {
      const sel = doc.getSelection();
      return !!sel?.rangeCount && !sel.isCollapsed && root.contains(sel.getRangeAt(0).startContainer);
    };
    const draw = () => {
      if (!passage || marked()) { paint(owner, []); return; }
      const at = locateQuote(plainText(store.blocks.get(passage.blockID)?.text), passage.quote, passage.start);
      if (at === undefined) { drop(); return; }
      const r = rangeOf(root, { blockID: passage.blockID, from: at, to: at + passage.quote.length });
      paint(owner, r ? [r] : []);
    };
    const drop = () => {
      if (!passage) return;
      passage = undefined;
      watch.disconnect();
      paint(owner, []);
      pick.current?.(undefined);
    };
    // Tippen und Sync ändern das DOM; höchstens einmal je Bild nachziehen, und nur, solange etwas gemerkt ist.
    const redraw = () => { frame ||= win.requestAnimationFrame(() => { frame = 0; draw(); }); };
    const watch = new MutationObserver(redraw);

    const onSelection = () => {
      const field = selectedField(doc, editable), id = field?.dataset?.editableId;
      if (!field || !id || !root.contains(field)) { if (passage) draw(); return; }
      const s = selectedText(field, editable);
      if (!s) return;
      const next = s.from === s.to ? undefined : anchorAt(store, id, s.from, s.to, PICKED_MAX);
      if (!next) { drop(); return; }
      if (!passage) watch.observe(root, { childList: true, characterData: true, subtree: true });
      passage = next;
      pick.current?.({ blocks: [id], text: next.quote });
      draw();
    };
    const report = () => {
      win.clearTimeout(timer);
      timer = 0;
      const text = blocksToMarkdown(store, blocks).trim().slice(0, PICKED_MAX);
      pick.current?.(text ? { blocks, text } : undefined);
    };
    const off = ctrl.subscribe(() => {
      if (blocks === ctrl.selected) return;
      const had = blocks.length > 0;
      blocks = ctrl.selected;
      win.clearTimeout(timer);
      timer = 0;
      if (blocks.length) { drop(); timer = win.setTimeout(report, SETTLE_MS); }
      else if (had) pick.current?.(undefined);
    });
    settle.current = () => { if (timer) report(); };
    // Vor allen anderen: ⌘J meint das Markierte, solange man im Editor ist; im Chat schließt es ihn wie immer.
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "j" || !ask.current) return;
      if (!(passage && marked()) && !(blocks.length && root.contains(doc.activeElement))) return;
      e.preventDefault();
      e.stopPropagation();
      settle.current?.();
      ask.current();
    };
    doc.addEventListener("selectionchange", onSelection);
    // WebKit meldet nicht immer eine neue Auswahl, wenn der Fokus in ein Eingabefeld geht (eben geöffnetes Panel).
    doc.addEventListener("focusin", redraw);
    win.addEventListener("keydown", key, true);
    return () => {
      doc.removeEventListener("selectionchange", onSelection);
      doc.removeEventListener("focusin", redraw);
      win.removeEventListener("keydown", key, true);
      off();
      watch.disconnect();
      win.clearTimeout(timer);
      win.cancelAnimationFrame(frame);
      paint(owner, []);
      settle.current = undefined;
      if (passage || blocks.length) pick.current?.(undefined);
    };
  }, [ctrl, store, root, editable, on]);
  return onAsk && onPick ? () => { settle.current?.(); ask.current?.(); } : undefined;
}
