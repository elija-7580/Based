// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine abgelehnte Eingabe beiseitelegen. Der Worker lehnt ab wie immer; danach darf das Fenster seine Fassung nur
// aufgeben, wenn jeder Inhalt, den es zeigt und den es hier nicht gibt, vollständig auf einer eigenen Seite steht.
// Im Zweifel `undefined`: Dann bleibt alles im Fenster, und der Hinweis rät zum Kopieren.
import { recordKey, WorkspaceStore, type Block, type RecordKeyString, type WireRecord } from "@based/core";
import { recoveredLines } from "./recoveredLines.js";
import { hasPage, keepOnPage } from "./recoveredPage.js";
import { splitEdit } from "./splitEdit.js";
import { versionKey, type Aside } from "./unsavedEdits.js";

/** So viele abgelehnte Eingaben merkt sich der Worker, um die nächsten desselben Fensters daran anzuschließen. */
const REMEMBERED = 200;

/** Was ein Fenster an einem Record eingegeben hat, seit er abgelehnt wurde. */
interface Refused {
  /** Der Stand, von dem die Ablehnung ausging, und wie ihn das Fenster nennt. */
  base: string;
  /** Derselbe Stand mit allem, was seither doch gespeichert wurde. */
  before: Block;
  /** Die abgelehnten Fassungen, die letzte zuletzt. */
  versions: string[];
}
/** Je Fenster und Record. */
export type Asides = Map<string, Refused>;

const nameOf = (window: number, key: RecordKeyString) => `${window}|${key}`;
const remember = (asides: Asides, name: string, refused: Refused) => {
  asides.delete(name);
  asides.set(name, refused);
  for (const oldest of asides.keys()) { if (asides.size <= REMEMBERED) break; asides.delete(oldest); }
};

/** Legt die abgelehnte Fassung auf die Seite, die dieses Fenster für diesen Record hat, oder auf eine neue. */
export function setAside(store: WorkspaceStore, asides: Asides, window: number, before: WireRecord | undefined, ours: WireRecord | undefined): Aside | undefined {
  if (before?.kind !== "block" || ours?.kind !== "block") return undefined;
  const key = recordKey(ours), record = store.record(key);
  if (record?.kind !== "block") return undefined;
  const lines = recoveredLines(store, before.data, ours.data, record.data, true), version = versionKey(ours);
  const page = lines && keepOnPage(store, [String(window), key], lines, [version]);
  if (!page) return undefined;
  remember(asides, nameOf(window, key), { base: versionKey(before), before: before.data, versions: [version] });
  return { ...page, record };
}

export interface Followed {
  /** So steht der Record danach im Speicher; `undefined`: wie bisher. */
  saved: WireRecord | undefined;
  page: { page: string; title: string } | undefined;
  /** Erst wenn alles gespeichert ist: Bis dahin gilt für einen zweiten Versuch der alte Stand. */
  done(): void;
}

/**
 * Die Eingabe setzt eine fort, die hier abgelehnt wurde, und das Fenster wusste das noch nicht: „Mi“ nach „M“, oder die
 * nächste Zelle derselben Zeile. An das abgelehnte „M“ gelegt, käme nur das „i“ in den fremden Text. Darum zählt alles seit
 * dem gemeinsamen Stand: Was niemandem widerspricht, wird gespeichert, der Rest steht ganz auf der Seite.
 */
export function followAside(store: WorkspaceStore, asides: Asides, window: number, before: WireRecord | undefined, ours: WireRecord | undefined): Followed | undefined {
  if (before?.kind !== "block" || ours?.kind !== "block") return undefined;
  const key = recordKey(ours), name = nameOf(window, key), refused = asides.get(name);
  if (!refused) return undefined;
  const from = versionKey(before), now = store.record(key);
  // Das Fenster hat inzwischen einen anderen Stand: Diese Eingabe steht für sich. Gemerkt bleibt es für `dropAside`.
  if (from !== refused.base && from !== refused.versions.at(-1)) return undefined;
  if (now?.kind !== "block") return undefined;
  const split = splitEdit(store, refused.before, ours.data, now.data), lines = recoveredLines(store, refused.before, split.rest, now.data, true);
  const versions = [...refused.versions, versionKey(ours)];
  const page = lines && keepOnPage(store, [String(window), key], lines, versions);
  if (!lines || (lines.length > 0 && !page && !store.isReadOnly)) return undefined;
  const saved = { kind: "block", data: split.saved } as WireRecord;
  return { saved: WorkspaceStore.sameContent(saved, now) ? undefined : saved, page, done: () => remember(asides, name, { base: refused.base, before: split.base, versions }) };
}

/**
 * Das Fenster hat seine Eingabe selbst überholt und zeigt sie nicht mehr: Was nur davon auf der Seite steht, nennt ihm kein
 * Hinweis. `version`: die zuletzt abgelehnte Fassung, denn nach einem Wechsel des Workers weiß er selbst nichts mehr davon.
 */
export function dropAside(store: WorkspaceStore, asides: Asides, window: number, key: RecordKeyString, version: string): void {
  const name = nameOf(window, key), refused = asides.get(name);
  asides.delete(name);
  keepOnPage(store, [String(window), key], [], [...(refused?.versions ?? []), version]);
}

/**
 * `ours` ist gespeichert. Hatte ein früherer Worker sie abgelehnt, und die Antwort ging mit ihm unter, liegt sie noch auf
 * einer Seite, von der das Fenster nichts weiß.
 */
export function arrived(store: WorkspaceStore, window: number, ours: WireRecord): void {
  const owner = [String(window), recordKey(ours)];
  if (hasPage(store, owner)) keepOnPage(store, owner, [], [versionKey(ours)]);
}
