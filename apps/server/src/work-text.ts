// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// What counts as text in a task, a request, a plan or a tracker, and whether somebody's text still stands in it. Text is
// kept as fingerprints only, so that a rewrite by the owner can be told from an edit that leaves foreign words standing.
import { createHash } from "node:crypto";
import { dataOf, MAIN_AGENT_ID, parseWorkflowAssignee, PLAN_TYPE, TASK_TYPE } from "@based/brain";
import { personRef, plainText, valueCase, type Block, type Database, type PropertySchema, type WireRecord } from "@based/core";

type Fields = Readonly<Record<string, unknown>>;
export type Words = readonly string[];
/** One foreign text: its phrases, and the words that came with it. */
export interface Mark { readonly p: readonly string[]; readonly w: readonly string[] }

/** Progress, structure and where the work belongs. Anything not listed, also a field of a later version, is content. */
const PLAN_NEUTRAL = new Set(["v", "id", "status", "createdAt", "startedAt", "taskID", "runID", "projectID", "dependsOn", "wave", "role", "budgetEUR", "foreign"]);
const TASK_NEUTRAL = new Set(["v", "id", "state", "source", "createdAt", "updatedAt", "attempts", "decisions", "targets", "question", "proposal",
  "waiting", "planRetry", "confirmed", "applied", "delegatedRunIDs", "goalReview", "serverRequest", "undo", "answer", "result", "error", "noteID",
  "projectID", "runID", "lease", "usage", "log", "personalIssue"]);
/** Structure of a tracker. Names, descriptions, formulas and instructions are text. */
const SCHEMA_NEUTRAL = new Set(["id", "databaseID", "blockID", "sk", "stamp", "type", "color", "statusGroups", "templateIDs", "defaultTemplateID", "nextUniqueID",
  "locked", "createdAt", "updatedAt", "numberFormat", "dateFormat", "relation", "rollup", "since", "auto"]);
/** Shown in every task, also without a value of its own. */
const COMPUTED: ReadonlySet<string> = new Set(["formula", "rollup"]);

/** Words in a row that count as the same text. Shorter texts count as a whole. */
const PHRASE = 3;
/** A text still counts as somebody's while more than this share of their words is in it. */
const KEPT = 1 / 3;
const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[\p{L}\p{N}\p{M}]+/gu;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const AGENT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isRow = (block: Block): boolean => block.parent.startsWith("d:");

/** Every text in `value` as its words; a number or a switch counts together with its field. */
function wordsOf(value: unknown, neutral: ReadonlySet<string> = new Set()): Words[] {
  const out: Words[] = [];
  const walk = (x: unknown, field: string) => {
    if (typeof x === "string") {
      const text = x.trim();
      if (text && text !== MAIN_AGENT_ID) out.push(text.toLowerCase().match(WORDS) ?? [text]);
    } else if (Array.isArray(x)) for (const item of x) walk(item, field);
    else if (x && typeof x === "object") {
      for (const [key, item] of Object.entries(x)) if (!neutral.has(key)) walk(item, key);
    } else if (x !== undefined && x !== null) out.push([`${field}=${String(x)}`]);
  };
  walk(value, "");
  return out;
}

/** Only picked or ticked, so it can carry no text: an existing choice, a number, a switch, a day, an agent. */
function picked(value: unknown, property: PropertySchema | undefined): boolean {
  const [kind, x] = valueCase(value as never) ?? [];
  const offered = (id: unknown) => property?.options?.some(option => option.id === id) === true;
  switch (kind) {
    case "select": case "status": return offered(x);
    case "multiSelect": return Array.isArray(x) && x.every(offered);
    case "checkbox": return typeof x === "boolean";
    case "number": return typeof x === "number";
    case "date": return !!x && typeof x === "object" && Object.values(x).every(v => v === null || typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && ISO_DAY.test(v)));
    case "person": return Array.isArray(x) && x.every(v => {
      const ref = typeof v === "string" ? personRef(v) : undefined;
      return !!ref && (ref.id === MAIN_AGENT_ID || AGENT_ID.test(ref.id));
    });
    default: return false;
  }
}

/** The texts an agent would read from this record. `db`: the tracker of a task, to tell a choice from text. */
export function textsOf(block: Block | undefined, db?: Database): Words[] {
  if (!block) return [];
  if (block.type === TASK_TYPE) return wordsOf(dataOf<Fields>(block, TASK_TYPE), TASK_NEUTRAL);
  if (block.type === PLAN_TYPE) return wordsOf([plainText(block.text), dataOf<Fields>(block, PLAN_TYPE)], PLAN_NEUTRAL);
  if (!isRow(block)) return wordsOf(plainText(block.text));
  const typed = Object.entries(block.values ?? {}).filter(([id, value]) => !picked(value, db?.properties.find(p => p.id === id)));
  return wordsOf([plainText(block.text), ...typed.map(([, value]) => valueCase(value)?.[1] ?? value)]);
}

/** Names and descriptions in a tracker or in one of its properties. */
export function schemaTexts(record: WireRecord | undefined): Words[] {
  if (record?.kind === "database") return [...wordsOf(plainText(record.data.title)), ...wordsOf(record.data.properties, SCHEMA_NEUTRAL)];
  return record?.kind === "property" ? wordsOf(record.data.schema, SCHEMA_NEUTRAL) : [];
}

const workflowSteps = (block: Block | undefined): readonly Fields[] => {
  const steps = (block?.props as { taskWorkflow?: { steps?: unknown } } | undefined)?.taskWorkflow?.steps;
  return Array.isArray(steps) ? steps.filter((step): step is Fields => !!step && typeof step === "object") : [];
};
export const workflowTexts = (block: Block | undefined): Words[] => wordsOf(workflowSteps(block).map(step => step.instructions));

/** What a run reads from the tracker of its task: names in use there, and the instructions of its own step. */
export function trackerTexts(row: Block, db: Database, holder: Block | undefined, assignee: string | undefined): Words[] {
  const step = workflowSteps(holder).find(s => s.statusID === parseWorkflowAssignee(assignee)?.statusID);
  const named = db.properties.filter(p => row.values?.[p.id] !== undefined || COMPUTED.has(p.type)).map(({ options, ...property }) => {
    const value = [valueCase(row.values?.[property.id])?.[1]].flat();
    return [property, (options ?? []).filter(o => value.includes(o.id) || o.id === step?.nextStatusID).map(o => o.name)];
  });
  return [...wordsOf(plainText(db.title)), ...wordsOf(named, SCHEMA_NEUTRAL), ...wordsOf(step?.instructions)];
}

const fingerprint = (words: Words) => createHash("sha256").update(words.join(" ")).digest("base64url").slice(0, 16);
const phrasesOf = (words: Words, length = Math.min(PHRASE, words.length)) =>
  Array.from({ length: Math.max(0, words.length - length + 1) }, (_, i) => words.slice(i, i + length));

/** What a change puts into a record. Leaving something out changes the meaning of what remains, so that counts too. */
export function marksOf(now: readonly Words[], before: readonly Words[]): Mark[] {
  const whole = new Set(before.map(fingerprint)), old = new Set(before.flatMap(words => phrasesOf(words)).map(fingerprint));
  const known = new Set(before.flat());
  const mark = (words: Words): Mark => {
    const all = phrasesOf(words), fresh = all.filter(part => !old.has(fingerprint(part))), parts = fresh.length ? fresh : all;
    const own = [...new Set(parts.flat())], added = own.filter(word => !known.has(word));
    return { p: [...new Set(parts.map(fingerprint))], w: (added.length ? added : own).map(word => fingerprint([word])) };
  };
  const changed = now.filter(words => !whole.has(fingerprint(words)));
  if (changed.length) return changed.map(mark);
  const left = new Set(now.map(fingerprint));
  return [...whole].some(text => !left.has(text)) ? now.map(mark) : [];
}

/** Does any of these texts still stand, also inside a longer sentence or with some of its words exchanged? */
export function stands(marks: readonly Mark[], texts: readonly Words[]): boolean {
  if (!marks.length) return false;
  const here = texts.map(words => ({
    phrases: new Set(Array.from({ length: PHRASE }, (_, i) => phrasesOf(words, i + 1)).flat().map(fingerprint)),
    words: new Set(words.map(word => fingerprint([word]))),
  }));
  return marks.some(({ p, w }) => here.some(({ phrases, words }) =>
    p.some(part => phrases.has(part)) || w.filter(word => words.has(word)).length > w.length * KEPT));
}
