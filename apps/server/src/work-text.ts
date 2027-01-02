// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// What counts as text in a task, a request, a plan or a tracker, and whether somebody's text still stands in it. Text is
// kept as fingerprints only, so that a rewrite by the owner can be told from an edit that leaves foreign words standing.
import { createHash } from "node:crypto";
import { dataOf, MAIN_AGENT_ID, parseWorkflowAssignee, PLAN_TYPE, RUN_TYPE, SCHEDULE_TYPE, TASK_TYPE, type TaskData, type TaskRowFact } from "@based/brain";
import { personRef, plainText, valueCase, type Block, type Database, type PropertySchema, type WireRecord } from "@based/core";

type Fields = Readonly<Record<string, unknown>>;
/** One text as it stands in the record, and its words to compare it with a later version. */
export interface Words { readonly text: string; readonly words: readonly string[] }
/** One foreign text: its phrases, and the words that came with it. */
export interface Mark { readonly p: readonly string[]; readonly w: readonly string[]; /** Counts only where a request shows it (`shownTexts`). */ readonly shown?: true }

/** Progress, structure and where the work belongs. Anything not listed, also a field of a later version, is content. */
const PLAN_NEUTRAL = new Set(["v", "id", "status", "createdAt", "startedAt", "taskID", "runID", "projectID", "dependsOn", "wave", "role", "budgetEUR", "foreign"]);
const TASK_NEUTRAL = new Set(["v", "id", "state", "source", "createdAt", "updatedAt", "attempts", "decisions", "targets", "question", "proposal",
  "waiting", "planRetry", "confirmed", "applied", "delegatedRunIDs", "goalReview", "serverRequest", "undo", "answer", "result", "error", "noteID",
  "projectID", "runID", "lease", "usage", "log", "personalIssue"]);
/** Structure of a tracker. Names, descriptions, formulas and instructions are text. */
const SCHEMA_NEUTRAL = new Set(["id", "databaseID", "blockID", "sk", "stamp", "type", "color", "statusGroups", "templateIDs", "defaultTemplateID", "nextUniqueID",
  "locked", "createdAt", "updatedAt", "numberFormat", "dateFormat", "relation", "rollup", "since", "auto"]);
/** Words in a row that count as the same text. Shorter texts count as a whole. */
const PHRASE = 3;
/** A text still counts as somebody's while more than this share of their words is in it. */
const KEPT = 1 / 3;
/** Every character counts except plain white space: a sign, an invisible one and an unusual space are words of their own. */
const WORDS = /[\p{L}\p{N}\p{M}]+|[^ \t\r\n]/gu;
/** Written without spaces between words: every character counts. So does any longer run of letters. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;
const LONGEST_WORD = 24;
const BLANK = /^[ \t\r\n]*$/;
/** A change with more phrases than this is not kept in parts: it stays foreign while the record has any text. */
const PHRASES_MAX = 1500;
const ANY_TEXT = "*";
/** Somebody put a record without text of its own where it is now, such as a toggle with notes in it. */
const PLACED: Mark = { p: ["+"], w: [] };
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const AGENT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isRow = (block: Block): boolean => block.parent.startsWith("d:");

const splitWords = (text: string): string[] => (text.normalize("NFKC").toLowerCase().match(WORDS) ?? [text])
  .flatMap(word => word.length > LONGEST_WORD || UNSPACED.test(word) ? [...word] : [word]);

/** The words of a text without signs, so that formatting around them makes no difference. */
export const wordsIn = (text: string): string[] => splitWords(text).filter(word => /[\p{L}\p{N}]/u.test(word));

/** Every text in `value` as its words; a number or a switch counts together with its field. */
function wordsOf(value: unknown, neutral: ReadonlySet<string> = new Set()): Words[] {
  const out: Words[] = [];
  const walk = (x: unknown, field: string) => {
    if (typeof x === "string") {
      if (!BLANK.test(x) && x !== MAIN_AGENT_ID) out.push({ text: x, words: splitWords(x) });
    } else if (Array.isArray(x)) for (const item of x) walk(item, field);
    else if (x && typeof x === "object") {
      for (const [key, item] of Object.entries(x)) if (!neutral.has(key)) walk(item, key);
    } else if (x !== undefined && x !== null) {
      const text = `${field}=${String(x)}`;
      out.push({ text, words: [text] });
    }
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

/** An issue without what only stands next to it: who wrote it, and titles of pull requests (`shownTexts`). */
function requestTexts(block: Block): Fields {
  const { githubIssue, ...request } = dataOf<TaskData>(block, TASK_TYPE) ?? {} as Partial<TaskData>;
  if (!githubIssue) return request;
  const { author: _author, pulls: _pulls, ...issue } = githubIssue;
  return { ...request, githubIssue: issue };
}

/** The texts an agent would read from this record. `db`: the tracker of a task, to tell a choice from text. */
export function textsOf(block: Block | undefined, db?: Database): Words[] {
  if (!block) return [];
  if (block.type === TASK_TYPE) return wordsOf(requestTexts(block), TASK_NEUTRAL);
  if (block.type === PLAN_TYPE) return wordsOf([plainText(block.text), dataOf<Fields>(block, PLAN_TYPE)], PLAN_NEUTRAL);
  // Values of a page outside a database count as well: they show again once it is a task.
  const typed = Object.entries(block.values ?? {}).filter(([id, value]) => !picked(value, db?.properties.find(p => p.id === id)));
  return wordsOf([plainText(block.text), ...typed.map(([, value]) => valueCase(value)?.[1] ?? value)]);
}

/** Kept with their own rules (`textsOf`, run-access.ts). */
const OWN_RULES: ReadonlySet<string> = new Set([TASK_TYPE, PLAN_TYPE, RUN_TYPE, SCHEDULE_TYPE]);

/** What an app without accounts writes as the name of its user. */
const WHOEVER_WRITES = "me";

/** Texts that are content only where a request shows them: who made or edited it, and what an agent, a project or a table keeps in its settings. */
export function shownTexts(block: Block | undefined): Words[] {
  if (!block) return [];
  const { taskWorkflow: _, ...props } = (block.props ?? {}) as Fields;
  const pulls = dataOf<TaskData>(block, TASK_TYPE)?.githubIssue?.pulls;
  return [...wordsOf(pulls?.map(pull => pull.title)), ...wordsOf([block.createdBy, block.updatedBy].filter(name => name !== WHOEVER_WRITES)), ...(OWN_RULES.has(block.type) ? [] : wordsOf(stringsIn(props)))];
}

function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(stringsIn) : [];
}

/** A piece of a request, to compare it with what somebody wrote. */
export const pieceTexts = (text: string): Words[] => wordsOf(text);
/** Formulas can put a text together from parts, so it does not stand in the result. */
export const formulaTexts = (db: Database | undefined): Words[] => wordsOf(db?.properties.filter(p => p.type === "formula") ?? [], SCHEMA_NEUTRAL);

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

/** What a run reads from the tracker of its task: `facts` of its request, names in use there, and the instructions of its own step. */
export function trackerTexts(row: Block, db: Database, facts: readonly TaskRowFact[], holder: Block | undefined, assignee: string | undefined): Words[] {
  const step = workflowSteps(holder).find(s => s.statusID === parseWorkflowAssignee(assignee)?.statusID);
  const shown = new Set(facts.map(fact => fact.propertyID));
  const named = db.properties.filter(p => row.values?.[p.id] !== undefined || shown.has(p.id)).map(({ options, ...property }) => {
    const value = [valueCase(row.values?.[property.id])?.[1]].flat();
    return [property, (options ?? []).filter(o => value.includes(o.id) || o.id === step?.nextStatusID).map(o => o.name)];
  });
  return [...wordsOf(plainText(db.title)), ...wordsOf(named, SCHEMA_NEUTRAL), ...wordsOf(facts.map(fact => fact.text)), ...wordsOf(step?.instructions)];
}

const fingerprint = (words: readonly string[]) => createHash("sha256").update(words.join(" ")).digest("base64url").slice(0, 8);
const phrasesOf = (words: readonly string[], length = Math.min(PHRASE, words.length)) =>
  Array.from({ length: Math.max(0, words.length - length + 1) }, (_, i) => words.slice(i, i + length));

/**
 * What a change puts into a record. Whether a text is new is told by its characters, not by its words: a change the words
 * do not show makes the whole text theirs. Leaving something out changes the meaning of what remains, so that counts too.
 * `placed`: they put the record into the task, so all of it is their choice.
 */
export function marksOf(now: readonly Words[], before: readonly Words[], placed = false): Mark[] {
  if (placed) return now.length ? marksOf(now, []) : [PLACED];
  const whole = new Set(before.map(({ text }) => text)), old = new Set(before.flatMap(({ words }) => phrasesOf(words)).map(fingerprint));
  const known = new Set(before.flatMap(({ words }) => words));
  const mark = ({ words }: Words): Mark => {
    const all = phrasesOf(words), fresh = all.filter(part => !old.has(fingerprint(part))), parts = fresh.length ? fresh : all;
    if (parts.length > PHRASES_MAX) return { p: [ANY_TEXT], w: [] };
    const own = [...new Set(parts.flat())], added = own.filter(word => !known.has(word));
    return { p: [...new Set(parts.map(fingerprint))], w: (added.length ? added : own).map(word => fingerprint([word])) };
  };
  const changed = now.filter(({ text }) => !whole.has(text));
  if (changed.length) return changed.map(mark);
  const left = new Set(now.map(({ text }) => text));
  return [...whole].some(text => !left.has(text)) ? now.map(mark) : [];
}

/** Does one of these texts still stand in `text`? That somebody only put the record where it is says nothing about its words. */
export const standsIn = (marks: readonly Mark[], text: Words): boolean => stands(marks.filter(({ p }) => !p.includes(PLACED.p[0]!)), [text]);

/** Does any of these texts still stand, also inside a longer sentence or with some of its words exchanged? */
export function stands(marks: readonly Mark[], texts: readonly Words[]): boolean {
  if (!marks.length) return false;
  if (marks.some(({ p }) => p.includes(PLACED.p[0]!) || (texts.length > 0 && p.includes(ANY_TEXT)))) return true;
  const here = texts.map(({ words }) => ({
    phrases: new Set(Array.from({ length: PHRASE }, (_, i) => phrasesOf(words, i + 1)).flat().map(fingerprint)),
    words: new Set(words.map(word => fingerprint([word]))),
  }));
  return marks.some(({ p, w }) => here.some(({ phrases, words }) =>
    p.some(part => phrases.has(part)) || w.filter(word => words.has(word)).length > w.length * KEPT));
}
