// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschau vor einem Notion-Import (#898): was gelesen wurde, wohin es kommt, was abweicht. Geschrieben ist bis dahin nichts.
// Nach der Bestätigung gilt das Gelesene weiter, solange Notion seither nichts geändert hat.
import type { JSONValue } from "../json.js";
import { NotionAPIError, type NotionClient } from "./notion-api/client.js";
import { at, jarr, jstr, nid, notionTitle, templateIDs, type NotionSnapshot } from "./notion-api/crawler.js";

export interface NotionPreview {
  source: "everything" | "links" | "export";
  /** Titel der obersten Seiten und Datenbanken (höchstens `MAX_ROOTS`) und ihre Gesamtzahl. */
  roots: string[];
  rootCount: number;
  pages: number;
  rows: number;
  databases: number;
  /** Mindestzahlen: Unterseiten zeigen sich erst im Seiteninhalt, oder Notion hat seine Liste gekürzt. */
  atLeast: boolean;
  /** Mindestzahl, weil Unterseiten erst der Inhalt zeigt: sie kommen noch dazu. */
  subpages?: boolean;
  /** Mindestzahl, weil Notion seine Liste gekürzt hat: Was fehlt, liest Based nicht. */
  capped?: boolean;
  /** Dateien kommen mit, sind aber noch nicht geprüft. */
  files?: boolean;
  /** Was nach jetzigem Stand anders ankommt. */
  limits: string[];
}

export type PreviewScope = Required<Pick<NotionPreview, "subpages" | "capped" | "files">>;
export const scopeFacts = (s: PreviewScope) => ({ ...s, atLeast: s.subpages || s.capped });

/** `false`: nicht importieren. */
export type ConfirmNotionPreview = (p: NotionPreview) => Promise<boolean>;

export const SOURCE_CHANGED = "Notion changed after the preview, or the preview was open for a while. Based read the structure again, so the numbers can differ.";

/** Länger gilt eine Vorschau nicht: Notions Dateiadressen laufen nach einer Stunde ab. */
const MAX_AGE_MS = 30 * 60_000;
const MAX_ROOTS = 5;

type Edited = { id: string; time: string; parent: string | undefined };
/** Die zuletzt bearbeiteten Objekte; `undefined`, wenn Notion sie nicht nennt. */
type Latest = Edited[] | undefined;

async function latest(client: NotionClient): Promise<Latest> {
  let r: JSONValue;
  try { r = await client.post("search", { page_size: 100, sort: { direction: "descending", timestamp: "last_edited_time" } }); }
  catch (e) { if (e instanceof NotionAPIError && (e.kind === "notFound" || e.kind === "restricted")) return undefined; throw e; }
  return jarr(at(r, "results")).flatMap((x) => {
    const id = nid(at(x, "id")), parent = at(x, "parent");
    return id === undefined ? [] : [{ id, time: jstr(at(x, "last_edited_time")) ?? "", parent: nid(at(parent, jstr(at(parent, "type")) ?? "")) }];
  });
}

/** Neu, bearbeitet oder verschwunden. `known`: nur, was diesen Import betrifft. */
function differs(before: Latest, after: Latest, known: ReadonlySet<string> | undefined): boolean {
  if (before === undefined || after === undefined) return true;
  const key = (e: Edited) => `${e.id} ${e.time}`, mine = (e: Edited) => known === undefined || known.has(e.id) || (e.parent !== undefined && known.has(e.parent));
  const was = new Set(before.map(key)), is = new Set(after.map(key));
  // Ganz unten fällt aus der Liste, was neuere Bearbeitungen verdrängen: das ist keine Änderung.
  const oldest = after.length > 0 ? after[after.length - 1]!.time : "";
  return after.some((e) => !was.has(key(e)) && mine(e)) || before.some((e) => !is.has(key(e)) && e.time > oldest && mine(e));
}

/** Merkt sich den Stand der Quelle vor dem Lesen und sagt nach der Bestätigung, ob er noch gilt. */
export async function watchSource(client: NotionClient, now: () => number): Promise<{ changed(known?: ReadonlySet<string>): Promise<boolean> }> {
  const started = now(), before = await latest(client);
  return { changed: async (known) => now() - started > MAX_AGE_MS || differs(before, await latest(client), known) };
}

/** Zahlen und oberste Titel aus einem Stand ohne Seiteninhalt. */
export function previewOfSnapshot(snap: NotionSnapshot, source: "everything" | "links", scope: PreviewScope, limits: readonly string[]): NotionPreview {
  const templates = templateIDs(snap), rows = new Set([...snap.rows.values()].flat().filter((id) => !templates.has(id)));
  // Was in einem Block einer Seite steckt, rückt beim Lesen des Inhalts dorthin. Oben steht es nur, wenn es selbst gewählt ist.
  const tops = snap.roots.map((r) => ("page" in r ? snap.pages.get(r.page) : snap.databases.get(r.database)) ?? null)
    .filter((o) => source === "links" || at(o, "parent", "type") !== "block_id");
  const titles = tops.map((o) => notionTitle(o) || "Untitled");
  return {
    source, roots: titles.slice(0, MAX_ROOTS), rootCount: titles.length,
    pages: [...snap.pages.keys()].filter((id) => !rows.has(id) && !templates.has(id)).length, rows: rows.size, databases: snap.dataSources.size,
    ...scopeFacts(scope), limits: [...limits],
  };
}

export const previewRoots = (titles: readonly string[]) => ({ roots: titles.slice(0, MAX_ROOTS), rootCount: titles.length });
