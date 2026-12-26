// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schnelle Prüfung gewöhnlicher Blöcke beim Laden der eigenen Datei (25.12.2026). Zod prüfte bei 151 000 Einträgen
// rund 0,3 s lang bei jedem Start; fast alle Blöcke bestehen aber nur aus wenigen, immer gleichen Feldern.
//
// Regel: Diese Prüfung lässt nichts durch, was `S.block` ablehnt, und baut denselben Record in derselben Feldfolge. Sie
// kennt nur einen Teil der gültigen Formen. Alles andere – ein unbekanntes Feld, ein Wert, den sie nicht sicher
// beurteilt, etwas Ungültiges – beantwortet sie mit `undefined`, und dann entscheidet Zod (mit seiner Meldung). Ein neues
// Feld im Schema läuft damit von selbst über Zod. Wird ein Feld im Schema enger gefasst, muss es hier mit;
// test/fast-block.test.ts vergleicht beide Wege über alle Testdaten und über zufällig verfälschte Blöcke.
import type { Block, PropertyValue, RichText, Stamp } from "./records.js";
import * as S from "./schema.js";

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string";
/** Wie `z.number()`: ohne NaN und Unendlich (aus JSON käme es als `1e999`). */
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isBoolean = (v: unknown) => v === true || v === false;

/** Eltern vieler Geschwister stehen in der Datei je Zeile neu; der Durchlauf teilt sich je Elternteil einen Text. */
export type SharedStrings = Map<string, string>;
function share(pool: SharedStrings | undefined, s: string): string {
  if (!pool) return s;
  const known = pool.get(s);
  if (known !== undefined) return known;
  pool.set(s, s);
  return s;
}

function fastStamp(v: unknown, pool?: SharedStrings): Stamp | undefined {
  if (!isObject(v)) return undefined;
  let n = 0;
  for (const _ in v) n++;
  const { millis, counter, node } = v;
  if (n !== 3 || !Number.isSafeInteger(millis) || !Number.isSafeInteger(counter) || (counter as number) < 0 || !isString(node)) return undefined;
  return { millis: millis as number, counter: counter as number, node: share(pool, node) };
}

/** `{ "<name>": { "_0": x } }` mit genau diesen Schlüsseln: Name und Wert, sonst `undefined`. */
function onlyKey(v: unknown): string | undefined {
  if (!isObject(v)) return undefined;
  let key: string | undefined;
  for (const k in v) {
    if (key !== undefined) return undefined;
    key = k;
  }
  return key;
}

/** Textlauf: reiner Text, Text mit einer Auszeichnung, Verweis auf eine Seite. Mehr entscheidet das Schema. */
function fastRun(v: unknown): Raw | undefined {
  if (!isObject(v)) return undefined;
  let t: string | undefined, m: Raw | undefined, mention: Raw | undefined;
  for (const k in v) {
    const x = v[k];
    if (k === "t") {
      if (!isString(x)) return undefined;
      t = x;
    } else if (k === "m") {
      const mark = onlyKey(x);
      if (mark !== "b" && mark !== "i" && mark !== "u" && mark !== "s" && mark !== "c") return undefined;
      if (!isBoolean((x as Raw)[mark])) return undefined;
      m = x as Raw;
    } else if (k === "mention") {
      if (onlyKey(x) !== "page" || onlyKey((x as Raw).page) !== "_0" || !isString(((x as Raw).page as Raw)._0)) return undefined;
      mention = x as Raw;
    } else return undefined;
  }
  // Feldfolge wie im Schema: t, m, mention
  if (mention !== undefined) return m !== undefined ? undefined : t === undefined ? { mention } : { t, mention };
  if (t === undefined) return undefined;
  return m === undefined ? { t } : { t, m };
}

function fastText(v: unknown): RichText | undefined {
  if (isString(v)) return v;
  if (!Array.isArray(v)) return undefined;
  const out = new Array(v.length) as Raw[];
  for (let i = 0; i < v.length; i++) {
    let run = fastRun(v[i]);
    if (!run) {
      const r = S.textRun.safeParse(v[i]);
      if (!r.success) return undefined;
      run = r.data;
    }
    out[i] = run;
  }
  return out as RichText;
}

/** Ein Property-Wert der häufigen Arten. */
function fastValue(v: unknown): PropertyValue | undefined {
  const name = onlyKey(v);
  if (name === undefined || onlyKey((v as Raw)[name]) !== "_0") return undefined;
  const x = ((v as Raw)[name] as Raw)._0;
  switch (name) {
    case "select": case "status": case "url": case "email": case "phone": case "place":
      return isString(x) ? (v as PropertyValue) : undefined;
    case "text": {
      if (isString(x)) return v as PropertyValue;
      const text = fastText(x);
      return text === undefined ? undefined : ({ text: { _0: text } } as PropertyValue);
    }
    case "number": return isNumber(x) ? (v as PropertyValue) : undefined;
    case "uniqueID": return Number.isSafeInteger(x) ? (v as PropertyValue) : undefined;
    case "checkbox": return isBoolean(x) ? (v as PropertyValue) : undefined;
    case "multiSelect": case "person": case "relation":
      return Array.isArray(x) && x.every(isString) ? (v as PropertyValue) : undefined;
    case "date": {
      if (!isObject(x)) return undefined;
      for (const k in x) if (k !== "start" && k !== "end" && k !== "includeTime" && k !== "day" && k !== "endDay") return undefined;
      const { start, end, includeTime, day, endDay } = x;
      if (!isNumber(start) || !isBoolean(includeTime)) return undefined;
      const out: Raw = { start };
      if (end !== undefined) { if (!isNumber(end)) return undefined; out.end = end; }
      out.includeTime = includeTime;
      if (day !== undefined) { if (!isString(day)) return undefined; out.day = day; }
      if (endDay !== undefined) { if (!isString(endDay)) return undefined; out.endDay = endDay; }
      return { date: { _0: out } } as unknown as PropertyValue;
    }
    default: return undefined;
  }
}

function fastValues(v: unknown): Block["values"] | undefined {
  if (!isObject(v)) return undefined;
  const out: Record<string, PropertyValue> = {};
  for (const k in v) {
    if (k === "__proto__") return undefined;
    const x = fastValue(v[k]);
    if (x === undefined) return undefined;
    out[k] = x;
  }
  return out;
}

/** Blöcke mit genau einem, einfachen Merkmal (Häkchen, Symbol, Datenbank); alles andere prüft das Schema der Merkmale. */
function fastProps(v: unknown): Block["props"] | undefined {
  const name = onlyKey(v);
  if (name !== undefined) {
    const x = (v as Raw)[name];
    switch (name) {
      case "checked": case "isOpen": case "toggleable": case "wrap": case "isTemplate": if (isBoolean(x)) return v as Block["props"]; break;
      case "icon": case "color": case "language": case "url": case "databaseID": case "linkTarget": case "syncSource": case "teamspace": case "expression":
        if (isString(x)) return v as Block["props"];
    }
  }
  const r = S.blockProps.safeParse(v);
  return r.success ? (r.data as Block["props"]) : undefined;
}

/**
 * Ein Block aus gelesenem JSON, wenn er zu den gewöhnlichen Formen gehört – gleich dem Ergebnis von `S.block`, sonst
 * `undefined` (dann `safeParseRecordOfKind` fragen). `data` gehört dem Aufrufer; Teile davon stehen im Ergebnis.
 */
export function fastBlock(data: unknown, pool?: SharedStrings): Block | undefined {
  if (!isObject(data)) return undefined;
  let id: unknown, type: unknown, parent: unknown, sk: unknown, createdAt: unknown, updatedAt: unknown, createdBy: unknown, updatedBy: unknown, trashedAt: unknown;
  let text: RichText | undefined, props: Block["props"], values: Block["values"], stamp: Stamp | undefined;
  for (const k in data) {
    const v = data[k];
    switch (k) {
      case "id": id = v; break;
      case "type": type = v; break;
      case "parent": parent = v; break;
      case "sk": sk = v; break;
      case "createdAt": createdAt = v; break;
      case "updatedAt": updatedAt = v; break;
      case "createdBy": if (!isString(v)) return undefined; createdBy = v; break;
      case "updatedBy": if (!isString(v)) return undefined; updatedBy = v; break;
      case "trashedAt": if (!isNumber(v)) return undefined; trashedAt = v; break;
      case "text": if ((text = fastText(v)) === undefined) return undefined; break;
      case "props": if ((props = fastProps(v)) === undefined) return undefined; break;
      case "values": if ((values = fastValues(v)) === undefined) return undefined; break;
      case "stamp": if ((stamp = fastStamp(v, pool)) === undefined) return undefined; break;
      default: return undefined;
    }
  }
  if (!isString(id) || !isString(type) || !isString(parent) || !isString(sk) || !isNumber(createdAt) || !isNumber(updatedAt)) return undefined;
  if (parent !== "w" && !parent.startsWith("b:") && !parent.startsWith("d:")) return undefined;
  parent = share(pool, parent);
  // Feldfolge wie im Schema (Vergleiche und Kopien laufen über die Reihenfolge der Felder). Die häufigsten Formen als
  // ganzes Literal: ein Objekt in passender Größe statt eines, das Feld für Feld wächst (Zeit und Speicher).
  if (text !== undefined && stamp && updatedBy !== undefined && trashedAt === undefined) {
    if (createdBy === undefined) {
      if (props === undefined && values === undefined) return { id, type, parent, sk, text, createdAt, updatedAt, updatedBy, stamp } as Block;
      if (values === undefined) return { id, type, parent, sk, text, props, createdAt, updatedAt, updatedBy, stamp } as Block;
      if (props === undefined) return { id, type, parent, sk, text, values, createdAt, updatedAt, updatedBy, stamp } as Block;
    } else {
      if (props === undefined && values === undefined) return { id, type, parent, sk, text, createdAt, updatedAt, createdBy, updatedBy, stamp } as Block;
      if (values === undefined) return { id, type, parent, sk, text, props, createdAt, updatedAt, createdBy, updatedBy, stamp } as Block;
      if (props === undefined) return { id, type, parent, sk, text, values, createdAt, updatedAt, createdBy, updatedBy, stamp } as Block;
    }
  }
  const out: Raw = { id, type, parent, sk };
  if (text !== undefined) out.text = text;
  if (props !== undefined) out.props = props;
  if (values !== undefined) out.values = values;
  out.createdAt = createdAt;
  out.updatedAt = updatedAt;
  if (createdBy !== undefined) out.createdBy = createdBy;
  if (updatedBy !== undefined) out.updatedBy = updatedBy;
  if (trashedAt !== undefined) out.trashedAt = trashedAt;
  if (stamp !== undefined) out.stamp = stamp;
  return out as Block;
}
