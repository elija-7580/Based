// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { plainText, type Block } from "@based/core";

/** Name für Zeile, Karte, Termin und ihre Aktionen. Nur die leere Titelzelle bleibt leer. */
export const rowTitle = (row: Block, empty = "Untitled"): string => plainText(row.text) || empty;
