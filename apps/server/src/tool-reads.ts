// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Is text others wrote in what a tool returned to a run? That only makes the run ask before it uses the web or adds a
// routine (foreignReads.ts). It costs no right. What the owner wrote never counts, also next to text of others.
import type { Block, Database } from "@based/core";
import { schemaTexts, shownTexts, standsIn, textsOf, wordsIn, type Mark, type Words } from "./work-text.js";

/** One record others had a hand in. `active`: their text still stands in it. */
export interface Noted { readonly id: string; readonly marks: readonly Mark[]; readonly active: boolean }
export interface ToolRead { readonly input: unknown; readonly output: string }
export interface Records {
  blocks(ids: readonly string[]): Block[];
  database(id: string): Database | undefined;
}

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
/** Words in a row that tell a text in a page the tool read, and in one it only quotes or mentions. */
const READ = 3, QUOTED = 5;
/** A shorter text in a page that is only mentioned could be anybody's: "Done", "Next week". */
const QUOTED_MIN = 3;
/** Names and settings count once they are long enough to say something. */
const SHOWN_MIN = 4;
const DEPTH_MAX = 50;

const idsIn = (value: unknown): string[] => (JSON.stringify(value) ?? "").match(UUID) ?? [];
const key = (id: string): string => id.toLowerCase();

/** Runs of `length` words in the output, built once per length. */
function runsOf(output: string): (length: number) => ReadonlySet<string> {
  const words = wordsIn(output), sets = new Map<number, ReadonlySet<string>>();
  return length => {
    const runs = sets.get(length) ?? new Set(Array.from({ length: Math.max(0, words.length - length + 1) }, (_, i) => words.slice(i, i + length).join(" ")));
    sets.set(length, runs);
    return runs;
  };
}

/** What others wrote in this record, as it stands there now. */
function foreignTexts({ marks, active }: Noted, block: Block | undefined, db: Database | undefined, tracker: Database | undefined): string[][] {
  const pick = (texts: readonly Words[], shown: boolean) => {
    const own = marks.filter(mark => (mark.shown === true) === shown);
    return texts.filter(text => standsIn(own, text)).map(({ text }) => wordsIn(text));
  };
  const typed = db ? schemaTexts({ kind: "database", data: db }) : textsOf(block, tracker);
  return [...(active ? pick(typed, false) : []), ...pick(shownTexts(block), true).filter(words => words.length >= SHOWN_MIN)];
}

/** The records around this one. `near`: up to the page it is on, where a row is a page of its own. `all`: also beyond it. */
function around(block: Block | undefined, db: Database | undefined, records: Records): { near: string[]; all: string[] } {
  const near: string[] = [], all: string[] = [];
  let onPage = true, now = block;
  const add = (id: string) => { all.push(key(id)); if (onPage) near.push(key(id)); };
  if (db) { add(db.id); now = records.blocks([db.blockID])[0]; }
  for (let depth = 0; now && depth < DEPTH_MAX; depth++) {
    add(now.id);
    const inDatabase = now.parent.startsWith("d:"), parent = now.parent.slice(2), holder = inDatabase ? records.database(parent) : undefined;
    if (inDatabase || now.type === "page") onPage = false;
    if (holder) add(holder.id);
    now = now.parent === "w" ? undefined : records.blocks([holder?.blockID ?? parent])[0];
  }
  return { near, all };
}

export function showsOthersText({ input, output }: ToolRead, noted: readonly Noted[], records: Records): boolean {
  const given = idsIn(input), named = [...given, ...idsIn(output)], runs = runsOf(output);
  const asked = new Set(given.map(key)), seen = new Set(named.map(key));
  const shows = (words: readonly string[], atMost: number) => {
    const length = Math.min(atMost, words.length), here = runs(length);
    return length > 0 && words.some((_, i) => i + length <= words.length && here.has(words.slice(i, i + length).join(" ")));
  };
  /** Pages a returned record links to: a relation shows their titles without saying where they are from. */
  let linked: ReadonlySet<string> | undefined;
  const links = () => linked ??= new Set(records.blocks([...new Set(named)]).flatMap(({ values, text }) => idsIn([values, text])).map(key));
  return noted.some(record => {
    const block = records.blocks([record.id])[0], db = block ? undefined : records.database(record.id);
    const tracker = block?.parent.startsWith("d:") ? records.database(block.parent.slice(2)) : undefined;
    const here = foreignTexts(record, block, db, tracker).filter(words => shows(words, READ));
    if (!here.length) return false;
    const { near, all } = around(block, db, records), own = key(record.id);
    if (seen.has(own) || near.some(id => asked.has(id))) return true;
    return here.some(words => words.length >= QUOTED_MIN && shows(words, QUOTED)) && (all.some(id => seen.has(id)) || links().has(own));
  });
}
