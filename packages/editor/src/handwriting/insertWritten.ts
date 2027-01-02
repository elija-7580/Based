// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: Gelesenes (Markdown) in die Seite setzen, als ein Undo-Schritt. Ein Wort oder Satz hängt sich an den Text des
// Blocks; Listen, Titel und mehrere Zeilen werden eigene Blöcke darunter. In Code bleibt alles Text.
import { blockCommands as cmd, pageFormat, plainText, type Block, type WorkspaceStore } from "@based/core";

/** Eine Antwort des Modells lädt nichts nach und verlinkt nichts: `![a](https://…)` bleibt, was dasteht. */
const AS_TEXT = { addressesAsText: true } as const;
const alive = (b: Block | undefined): b is Block => b !== undefined && b.trashedAt === undefined;

/** Nimmt die Seite gerade Text an? Nicht gesperrt, nicht im Papierkorb oder gelöscht, und der Speicher schreibt. */
export function takesText(store: WorkspaceStore, pageID: string): boolean {
  return alive(store.blocks.get(pageID)) && !store.isReadOnly && !pageFormat(store, pageID).locked;
}

export function insertWritten(store: WorkspaceStore, pageID: string, target: string | undefined, text: string): void {
  if (!takesText(store, pageID)) throw new Error("This page cannot be changed right now.");
  store.atomic("Handwriting", () => {
    const at = target === undefined ? undefined : store.blocks.get(target);
    const last = store.children("b:" + pageID).filter((id) => alive(store.blocks.get(id))).at(-1);
    if (alive(at) && cmd.isTextBlock(at)) return append(store, at, text);
    const end = last === undefined ? undefined : store.blocks.get(last);
    if (end?.type === "text" && plainText(end.text) === "") return append(store, end, text);
    if (last !== undefined) return put(cmd.insertContentAfter(store, last, { text }, AS_TEXT));
    const made = cmd.insertBlock(store, { inside: pageID }, "text");
    const line = made && store.blocks.get(made.blockId);
    if (!line) throw new Error("This page cannot be changed right now.");
    append(store, line, text);
  });
}

function append(store: WorkspaceStore, block: Block, text: string) {
  const before = plainText(block.text), at = { blockId: block.id, from: before.length, to: before.length };
  if (before === "") return put(cmd.insertContent(store, at, { text }, AS_TEXT));
  const gap = /\s$/.test(before) ? "" : " ";
  if (block.type === "code") return put(cmd.insertContent(store, at, { text: gap + text }));
  const [only, ...more] = cmd.parsePaste({ text }, AS_TEXT);
  const sentence = only?.type === "text" && !more.length && !only.children.length && !Object.keys(only.props).length;
  put(sentence ? cmd.replaceText(store, at, [{ t: gap, m: {} }, ...only.text], { coalesce: null }) : cmd.insertContentAfter(store, block.id, { text }, AS_TEXT));
}

function put(done: unknown) {
  if (!done) throw new Error("The text could not be added here.");
}
