// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Spalten, die in Based anders ankommen als in Notion, für den Bericht beider Importwege.
import type { ImportBuilder } from "../builder.js";
import type { ImportPlace } from "../import-places.js";
import { at, jobj, jstr, notionTitle, type NotionSnapshot } from "./crawler.js";
import { notionPropertyID } from "./mapper.js";

export function noteConversions(snap: NotionSnapshot, builder: ImportBuilder): void {
  const conversions = new Map<string, Map<string, ImportPlace>>();
  for (const [ds, source] of snap.dataSources) {
    const db = builder.database(ds);
    if (!db) continue;
    const types = new Map(db.properties.map((p) => [p.id, p.type]));
    for (const [name, raw] of Object.entries(jobj(at(source, "properties")) ?? {})) {
      const kind = jstr(at(raw, "type")), id = notionPropertyID(ds, jstr(at(raw, "id")) ?? name), type = types.get(id);
      const title = notionTitle(source) || "Database";
      const note = (reason: string) => {
        const place: ImportPlace = { kind: "column", id, databaseID: ds, title: `${title} / ${name}`, ...(type === undefined ? { missing: "Based has no such column" } : {}) };
        conversions.set(reason, new Map([...(conversions.get(reason) ?? []), [`${title} (${ds}) / ${name}`, place]]));
      };
      if (kind === "button") note("Button actions ignored");
      if (kind === "formula" && type !== "formula") note("Formula imported as values only");
      if (kind === "rollup" && type !== "rollup") note("Rollup imported as values only");
      if (kind === "rollup" && type === "rollup" && at(raw, "rollup", "function") === "show_unique") note("Rollup of unique values repeats them in Based");
      if (kind === "relation" && type !== "relation") note("Relation imported as text");
    }
  }
  for (const [reason, names] of conversions) {
    const text = `${reason}: ${[...names.keys()].join(", ")}`;
    builder.notes.push(text);
    builder.point(text, ...names.values());
  }
}
