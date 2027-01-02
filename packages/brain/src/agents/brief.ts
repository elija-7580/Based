// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text, den ein Agent zu lesen bekommt, aus Stücken, die ihre Quelle nennen (docs/architecture/workspace-scope.md).
// Nur daraus entsteht ein Auftrag: ein nackter `string` passt nicht in den Typ. Ob ein Stück von jemand anderem als dem
// Besitzer ist, entscheidet der Server anhand genau dieser Liste (apps/server/src/run-access.ts).
import type { Block, Database, WorkspaceStore } from "@based/core";

/** Ein Record als Quelle: `b:<id>` ein Block (auch Lauf, Agent, Projekt …), `d:<id>` eine Datenbank. */
export type Origin = `b:${string}` | `d:${string}` | typeof SAID | typeof OUTSIDE | typeof UNKNOWN;
/** Worte dessen, der den Lauf gerade anlegt. Für sie steht sein Konto ein. */
export const SAID = "said";
/** Aus eigenen Konten des Besitzers, etwa der Betreff einer Mail. Dafür gilt der Vermerk `foreign`. */
export const OUTSIDE = "outside";
/** Niemand kennt die Quelle: gilt als fremd. */
export const UNKNOWN = "unknown";

/** Ein Stück ohne Quelle ist fester Text von Based. */
export interface Piece { readonly text: string; readonly from: readonly Origin[] }
declare const briefMark: unique symbol;
/** Überlebt `postMessage`: gewöhnliche Daten, die Marke gibt es nur im Typ. */
export interface Brief { readonly pieces: readonly Piece[]; readonly [briefMark]?: never }

/** Ein im Code ausgeschriebener Text. Ein berechneter (`string`, auch `${…}`) passt nicht. */
export type Literal<S extends string> = S extends string ? (Record<never, never> extends Record<S, 1> ? never : S) : never;
/** Auch ausgeschriebenen Text nennt man mit `fixed`; ohne das hat er beim Anlegen keine bekannte Quelle. */
export type BriefInput<S extends string = never> = Brief | (S & Literal<S>);

const sameOrigin = (a: readonly Origin[], b: readonly Origin[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function briefOf(pieces: readonly Piece[]): Brief {
  const out: Piece[] = [];
  for (const piece of pieces) {
    if (!piece.text) continue;
    const last = out.at(-1);
    if (last && sameOrigin(last.from, piece.from)) out[out.length - 1] = { text: last.text + piece.text, from: last.from };
    else out.push(piece);
  }
  return { pieces: out };
}

const made = (text: string, from: readonly Origin[]): Brief => briefOf([{ text, from: [...new Set(from)] }]);

/** Fester Text von Based; was eingesetzt wird, bringt seine Quelle mit. */
export function fixed(text: TemplateStringsArray, ...parts: readonly (Brief | number)[]): Brief {
  return briefOf(text.flatMap((piece, i) => {
    const part = parts[i];
    return [{ text: piece, from: [] }, ...(part === undefined ? [] : typeof part === "number" ? [{ text: String(part), from: [] }] : part.pieces)];
  }));
}
export const EMPTY: Brief = briefOf([]);
/** Fester Text, der als Konstante im Code steht. Nur für solche: `brief-sources.test.ts` prüft jede Stelle. */
export const constant = (text: string): Brief => made(text, []);

export const said = (text: string): Brief => made(text, [SAID]);
export const outside = (text: string): Brief => made(text, [OUTSIDE]);
export const unsourced = (text: string): Brief => made(text, [UNKNOWN]);
/** Text aus diesen Records (Blöcke, Läufe, Agenten, Projekte …). */
export const from = (ids: string | readonly string[], text: string): Brief => made(text, [ids].flat().map((id): Origin => `b:${id}`));
/** Namen aus einer Datenbank. */
export const fromDatabase = (id: string, text: string): Brief => made(text, [`d:${id}`]);
export const fromOrigins = (origins: readonly Origin[], text: string): Brief => made(text, origins);

const PLAIN_ID = /^[\w:-]{1,100}$/;
/** Eine Kennung sagt nichts, solange sie wie eine aussieht. */
export const idText = (id: string): Brief => (PLAIN_ID.test(id) ? made(id, []) : unsourced(id));

export const briefText = (brief: Brief): string => brief.pieces.map(piece => piece.text).join("");
export const isBrief = (x: unknown): x is Brief => !!x && typeof x === "object" && Array.isArray((x as Brief).pieces);
/** Was über den Typ hinweg als nackter Text ankommt, hat keine bekannte Quelle. */
export const asBrief = (x: Brief | string): Brief => (isBrief(x) ? x : unsourced(x));

/** Leere Teile fallen weg, wie bei `filter(Boolean).join(separator)`. */
export function joined(parts: readonly (Brief | undefined)[], separator: "" | "\n" | "\n\n" | " · " | ", "): Brief {
  const filled = parts.filter((part): part is Brief => !!part?.pieces.length);
  return briefOf(filled.flatMap((part, i) => [...(i ? [{ text: separator, from: [] }] : []), ...part.pieces]));
}

export function slice(brief: Brief, start: number, end = Infinity): Brief {
  let at = 0;
  return briefOf(brief.pieces.map(piece => {
    const begin = at;
    at += piece.text.length;
    return { text: piece.text.slice(Math.max(0, start - begin), Math.max(0, end - begin)), from: piece.from };
  }));
}
export const clipped = (brief: Brief, max: number, suffix: Brief = EMPTY): Brief =>
  briefText(brief).length > max ? joined([slice(brief, 0, max), suffix], "") : brief;
export function trimmed(brief: Brief): Brief {
  const text = briefText(brief), start = text.length - text.trimStart().length;
  return slice(brief, start, start + text.trim().length);
}

/** Stücke aus einer Anfrage (docs/architecture/workspace-scope.md); `undefined`, wenn sie keine sind. */
export function briefFrom(pieces: unknown): Brief | undefined {
  const valid = (piece: unknown): piece is Piece => {
    const { text, from: origins } = (piece ?? {}) as Partial<Record<keyof Piece, unknown>>;
    return typeof text === "string" && Array.isArray(origins) && origins.every(isOrigin);
  };
  return Array.isArray(pieces) && pieces.every(valid) ? { pieces } : undefined;
}

// MARK: Am Lauf

/** Je Text am Lauf: Quellen und lückenlose Abschnitte `[Länge, Stelle in refs …]` (docs/data-format.md). */
export interface TextOrigins { refs: string[]; parts: number[][] }

export function textOrigins(brief: Brief): TextOrigins {
  const refs = [...new Set(brief.pieces.flatMap(piece => piece.from))];
  return { refs, parts: brief.pieces.map(piece => [piece.text.length, ...piece.from.map(x => refs.indexOf(x))]) };
}

const isOrigin = (x: unknown): x is Origin => typeof x === "string" && (x === SAID || x === OUTSIDE || x === UNKNOWN || /^[bd]:./.test(x));

/** Der gespeicherte Text mit seinen Quellen; `undefined`, wenn sie fehlen oder nicht zu ihm passen. */
export function storedBrief(text: string, origins: unknown): Brief | undefined {
  const { refs, parts } = (origins ?? {}) as Partial<TextOrigins>;
  if (!Array.isArray(refs) || !Array.isArray(parts) || !refs.every(isOrigin)) return undefined;
  const pieces: Piece[] = [];
  let at = 0;
  for (const part of parts as unknown[]) {
    if (!Array.isArray(part) || !part.every(Number.isSafeInteger) || !(part[0] > 0)) return undefined;
    const [length, ...at2] = part as [number, ...number[]], sources = at2.map(i => refs[i] as Origin | undefined);
    if (sources.includes(undefined)) return undefined;
    pieces.push({ text: text.slice(at, at + length), from: sources as Origin[] });
    at += length;
  }
  return at === text.length ? briefOf(pieces) : undefined;
}

// MARK: Mitlesen, woher berechneter Text stammt

/** Mehr Quellen an einem Stück werden nicht einzeln genannt: dann gilt es wie ohne. */
const ORIGINS_MAX = 5000;
/** Wo ein Record steht und ob es ihn noch gibt, ist kein Text aus ihm. */
const BLOCK_PLACE = new Set<PropertyKey>(["id", "type", "parent", "sk", "trashedAt", "createdAt", "updatedAt", "stamp"]);
const DATABASE_PLACE = new Set<PropertyKey>(["id", "blockID", "stamp"]);

function watched<T extends Block | Database>(record: T, place: ReadonlySet<PropertyKey>, note: () => void): T {
  return new Proxy(record, {
    get(target, key) {
      if (!place.has(key)) note();
      return Reflect.get(target, key);
    },
  });
}

/** Eine Sicht auf die Records, die jeden gelesenen nennt; auch beim Durchlaufen aller. */
function watchedMap<T extends Block | Database>(map: Map<string, T>, each: (record: T) => T): Map<string, T> {
  const view = (record: T | undefined) => record && each(record);
  return new Proxy(map, {
    get(target, key) {
      switch (key) {
        case "get": case "peek": return (id: string) => view(target.get(id));
        case "values": case "loaded": return function* () { for (const record of target.values()) yield each(record); };
        case "entries": case Symbol.iterator: return function* () { for (const [id, record] of target.entries()) yield [id, each(record)]; };
        case "forEach": return (fn: (record: T, id: string, map: Map<string, T>) => void) => target.forEach((record, id) => fn(each(record), id, target));
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * Text, den Based aus mehreren Records zusammensetzt (Formel, Rollup, Seite als Markdown): `read` bekommt einen Store,
 * der mitschreibt, was es liest. `known`: woraus außerdem gelesen wird.
 */
export function traced<T>(store: WorkspaceStore, known: readonly Origin[], read: (store: WorkspaceStore) => T): { value: T; from: readonly Origin[] } {
  const seen = new Set<Origin>(known);
  const note = (origin: Origin) => () => { seen.add(origin); };
  const blocks = watchedMap(store.blocks, block => watched(block, BLOCK_PLACE, note(`b:${block.id}`)));
  const databases = watchedMap(store.databases, db => watched(db, DATABASE_PLACE, note(`d:${db.id}`)));
  const value = read(new Proxy(store, {
    get(target, key) {
      if (key === "blocks") return blocks;
      if (key === "databases") return databases;
      const found: unknown = Reflect.get(target, key, target);
      return typeof found === "function" ? found.bind(target) : found;
    },
  }));
  return { value, from: seen.size > ORIGINS_MAX ? [UNKNOWN] : [...seen] };
}
