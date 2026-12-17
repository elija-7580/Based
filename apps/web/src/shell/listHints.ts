// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { KEYMAP } from "./keymap.js";

function hint(id: string, label: string) {
  return { keys: KEYMAP.find(e => e.id === id)!.keys, label };
}

export const libraryHints = [
  hint("list.move", "move"), hint("list.open", "open"), hint("list.beside", "open beside"),
  hint("list.select", "select"), hint("list.clear", "clear"),
];
export const emptyHints = [hint("quickFind", "search")];
