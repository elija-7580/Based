// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Datenbank im Kleinen: ihre Ansicht und die ersten Zeilen, mit denselben Texten wie in der Liste, die das System
// zeichnet (layouts/SystemList.tsx). Für die Karte einer Datenbank mitten in einer Seite auf dem iPhone.
import { completionOf, isCompleted, valueCase, type Block, type Database, type DatabaseView, type QueryEngine } from "@based/core";
import { fieldText } from "../layouts/SystemList.js";
import { cardProperties } from "../layouts/shared.js";
import { rowTitle } from "./rowTitle.js";

export interface FirstRow { id: string; title: string; detail?: string; icon?: string; /** Fehlt, wenn die Datenbank nichts abzuhaken hat. */ done?: boolean }
/** Diese Arten zeigen Zeilen; ein Formular, ein Diagramm oder ein Dashboard hat keine. */
const LISTED: ReadonlySet<string> = new Set(["table", "list", "board", "gallery", "calendar", "timeline"]);

export function firstRows(engine: QueryEngine, db: Database, view: DatabaseView, most: number): { rows: FirstRow[]; count: number } | undefined {
  if (!LISTED.has(view.type)) return undefined;
  const all = engine.run(view, "").rows, completion = completionOf(db), props = cardProperties(view, db);
  const describe = (row: Block): FirstRow => {
    const done = completion && isCompleted(row, completion), status = completion && valueCase(row.values?.[completion.property.id])?.[1];
    // Das Zeichen davor sagt offen oder erledigt; der Status steht nur da, wenn er mehr sagt.
    const told = (id: string) => completion !== undefined && id === completion.property.id && (done === true || status === completion.open);
    const detail = props.filter((p) => !told(p.id)).map((p) => fieldText(engine, db, row, p)).filter(Boolean).slice(0, 2).join(" · ");
    const icon = row.props?.icon, emoji = typeof icon === "string" ? icon : icon?.emoji;
    return { id: row.id, title: rowTitle(row), ...(detail ? { detail } : {}), ...(emoji ? { icon: emoji } : {}), ...(completion ? { done: done === true } : {}) };
  };
  return { rows: all.slice(0, most).map(describe), count: all.length };
}
