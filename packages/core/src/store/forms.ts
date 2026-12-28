// Formular-Ansicht (Notion „Forms“): Fragen aus den Properties der Ansicht, Ausfüllen, Prüfen pro Property-Typ,
// Absenden legt eine Zeile an. Rein, ohne React; die Oberfläche (Astryx) liegt in der Shell, die öffentliche Seite im
// Server (apps/server/src/form-routes.ts). Beide prüfen und schreiben hier.
//
// Speicher: welche Properties gefragt werden und in welcher Reihenfolge, steht wie bei allen Ansichten in
// `view.properties` (sichtbar/Reihenfolge). Titel, Beschreibung, Pflichtfeld und Hilfetext liegen in `view.form` –
// ein Feld, das die Swift-App nicht kennt und dank „loose“-Schema unverändert mitschreibt (ADR 0002). Kein Feld ist
// Pflicht: ohne `view.form` gilt der Name der Ansicht als Titel und die Beschreibung der Datenbank.
import type { Database, DatabaseView, PropertySchema, PropertyValue } from "../model/records.js";
import { parseNumberInput } from "../model/numberInput.js";
import { coordinateError, encodePlace, parseCoordinate } from "../model/place.js";
import { formGuest } from "../model/people.js";
import { plainText } from "../richtext.js";
import { isTrashed } from "../query/engine.js";
import * as values from "../query/value.js";
import { addRow, isRunsDatabase, propertyOf, pv, updateView, visiblePropertyIDs } from "./database-ops.js";
import type { WorkspaceStore } from "./store.js";

/** Typen, die ein Formular abfragen kann (wie Swift FormLayout.supported). */
export const FORM_TYPES: ReadonlySet<string> = new Set(["title", "text", "number", "select", "multiSelect", "status", "date", "checkbox", "url", "email", "phone", "place"]);

export interface FormQuestionConfig {
  required?: boolean;
  description?: string;
}

export interface FormConfig {
  title?: string;
  description?: string;
  questions?: Record<string, FormQuestionConfig>;
}

export interface FormQuestion {
  prop: PropertySchema;
  required: boolean;
  description: string;
}

export interface PlaceAnswer { name?: string; address?: string; lat?: string; lon?: string }
/** Antwort je Property-Typ: Text (auch Zahl, Datum „YYYY-MM-DD[THH:MM]“, Option-ID), Liste (Multi-Select), Haken, Ort. */
export type FormAnswer = string | string[] | boolean | PlaceAnswer;
export type FormAnswers = Record<string, FormAnswer | undefined>;

export function formConfig(view: DatabaseView): FormConfig {
  const f = (view as { form?: unknown }).form;
  return f && typeof f === "object" && !Array.isArray(f) ? (f as FormConfig) : {};
}

export function formTitle(view: DatabaseView): string {
  const t = formConfig(view).title;
  return typeof t === "string" && t.trim() ? t : view.name;
}

export function formDescription(view: DatabaseView, db: Database): string {
  const d = formConfig(view).description;
  return typeof d === "string" ? d : db.summary !== undefined ? plainText(db.summary) : "";
}

/** Fragen in Anzeigereihenfolge. Der Titel ist standardmäßig Pflicht (wie in Swift), alles andere optional. */
export function formQuestions(view: DatabaseView, db: Database): FormQuestion[] {
  const cfg = formConfig(view).questions ?? {};
  return visiblePropertyIDs(view, db).flatMap((id) => {
    const prop = propertyOf(db, id);
    if (!prop || !FORM_TYPES.has(prop.type)) return [];
    const q = cfg[id] ?? {};
    return [{ prop, required: typeof q.required === "boolean" ? q.required : prop.type === "title", description: typeof q.description === "string" ? q.description : prop.description ?? "" }];
  });
}

/** Properties, die man als Frage hinzufügen kann (unterstützt, noch nicht sichtbar). */
export function hiddenFormProperties(view: DatabaseView, db: Database): PropertySchema[] {
  const shown = new Set(visiblePropertyIDs(view, db));
  return db.properties.filter((p) => FORM_TYPES.has(p.type) && !shown.has(p.id));
}

// MARK: Einstellungen (je ein Undo-Schritt)

function patchForm(store: WorkspaceStore, viewID: string, name: string, f: (c: FormConfig) => void) {
  updateView(store, viewID, (v) => {
    const cfg: FormConfig = structuredClone(formConfig(v));
    f(cfg);
    if (cfg.questions && Object.keys(cfg.questions).length === 0) delete cfg.questions;
    if (Object.keys(cfg).length === 0) delete (v as { form?: unknown }).form;
    else (v as { form?: unknown }).form = cfg;
  }, name, `form:${viewID}:${name}`);
}

export const setFormTitle = (store: WorkspaceStore, viewID: string, title: string) =>
  patchForm(store, viewID, "Form title", (c) => { if (title.trim()) c.title = title; else delete c.title; });

export const setFormDescription = (store: WorkspaceStore, viewID: string, description: string | undefined) =>
  patchForm(store, viewID, "Form description", (c) => { if (description === undefined) delete c.description; else c.description = description; });

function patchQuestion(store: WorkspaceStore, viewID: string, propID: string, name: string, f: (q: FormQuestionConfig) => void) {
  patchForm(store, viewID, name, (c) => {
    const qs = { ...(c.questions ?? {}) };
    const q = { ...(qs[propID] ?? {}) };
    f(q);
    if (Object.keys(q).length === 0) delete qs[propID];
    else qs[propID] = q;
    c.questions = qs;
  });
}

export const setQuestionRequired = (store: WorkspaceStore, viewID: string, propID: string, required: boolean) =>
  patchQuestion(store, viewID, propID, "Required", (q) => { q.required = required; });

export const setQuestionDescription = (store: WorkspaceStore, viewID: string, propID: string, description: string) =>
  patchQuestion(store, viewID, propID, "Question description", (q) => { if (description.trim()) q.description = description; else delete q.description; });

// MARK: Prüfen

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_LIKE = /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^\s/$.?#]+\.[^\s]+$/i;
const PHONE = /^\+?[0-9 ()./-]{3,}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;

/** Getippte Zahl → gespeicherter Wert: in einem Prozentfeld sind „25“ und „25 %“ 25 % (Anteil 0.25). */
export function numberAnswer(s: string, format?: string): PropertyValue | undefined {
  const percent = format === "percent", n = parseNumberInput(percent ? s.replace(/\s*%$/, "") : s);
  return n === undefined ? undefined : pv("number", percent ? Number((n / 100).toPrecision(12)) : n);
}

const str = (a: FormAnswer | undefined) => (typeof a === "string" ? a.trim() : "");

export function isBlank(a: FormAnswer | undefined): boolean {
  if (a === undefined || a === false) return true;
  if (typeof a === "string") return a.trim() === "";
  if (Array.isArray(a)) return a.length === 0;
  if (typeof a === "object") return !["name", "address", "lat", "lon"].some((k) => (a as Record<string, string | undefined>)[k]?.trim());
  return false;
}

/** Datum aus „YYYY-MM-DD“ oder „YYYY-MM-DDTHH:MM“ (lokale Zeit) → Swift-Sekunden; `undefined` wenn ungültig. */
export function parseFormDate(s: string): { start: number; includeTime: boolean } | undefined {
  const m = DATE.exec(s.trim());
  if (!m) return undefined;
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)];
  const date = new Date(y, mo - 1, d, h, mi);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || h > 23 || mi > 59) return undefined;
  return { start: values.fromJSDate(date), includeTime: m[4] !== undefined };
}

/**
 * Passt die Antwort noch zur Art der Frage? Die Spalte kann inzwischen eine andere sein: „Nein“ als Text ist kein Haken,
 * eine Mehrfachwahl kein Text.
 */
export function answerFits(type: string, a: FormAnswer | undefined): boolean {
  if (a === undefined) return true;
  if (type === "checkbox") return typeof a === "boolean";
  if (type === "multiSelect") return Array.isArray(a);
  if (type === "place") return typeof a === "object" && !Array.isArray(a);
  return typeof a === "string";
}

/** Fehlermeldung für eine Antwort, sonst `undefined`. */
export function validateAnswer(q: FormQuestion, a: FormAnswer | undefined): string | undefined {
  const { prop } = q;
  if (isBlank(a)) return q.required ? (prop.type === "checkbox" ? "Check this box to continue" : "This question is required") : undefined;
  if (!answerFits(prop.type, a)) return "This question has changed. Answer it again";
  switch (prop.type) {
    // Wie in der Zelle gelesen: in einem Prozentfeld sind „25“ und „25 %“ 0.25.
    case "number": return numberAnswer(str(a), prop.numberFormat) ? undefined : "Enter a number";
    case "email": return EMAIL.test(str(a)) ? undefined : "Enter an email address";
    case "url": return URL_LIKE.test(str(a)) ? undefined : "Enter a link";
    case "phone": return PHONE.test(str(a)) && /\d/.test(str(a)) ? undefined : "Enter a phone number";
    case "date": return parseFormDate(str(a)) ? undefined : "Enter a valid date";
    case "select": case "status": return prop.options?.some((o) => o.id === str(a)) ? undefined : "Choose an option";
    case "multiSelect": {
      const ids = Array.isArray(a) ? a : [];
      return ids.every((id) => prop.options?.some((o) => o.id === id)) ? undefined : "Choose from the options";
    }
    case "place": {
      const p = (typeof a === "object" && !Array.isArray(a) ? a : {}) as PlaceAnswer;
      return coordinateError(p.lat, p.lon);
    }
    default: return undefined;
  }
}

export function validateForm(questions: readonly FormQuestion[], answers: FormAnswers): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const q of questions) {
    const e = validateAnswer(q, answers[q.prop.id]);
    if (e) errors[q.prop.id] = e;
  }
  return errors;
}

/** Ort wie Swift `PlaceValue.raw`: ohne Koordinaten und Adresse nur der Name, sonst JSON mit sortierten Schlüsseln. */
export function placeRaw(p: PlaceAnswer): string | undefined {
  const lat = parseCoordinate(p.lat), lon = parseCoordinate(p.lon);
  const ok = lat !== undefined && lon !== undefined && !Number.isNaN(lat) && !Number.isNaN(lon);
  return encodePlace({ ...(p.name ? { name: p.name } : {}), ...(p.address ? { address: p.address } : {}), ...(ok ? { lat, lon } : {}) });
}

/** Antworten → Titel und Werte einer neuen Zeile (nur gültige, nicht-leere Antworten). */
export function answersToRow(questions: readonly FormQuestion[], answers: FormAnswers): { title: string; values: Record<string, PropertyValue> } {
  let title = "";
  const out: Record<string, PropertyValue> = {};
  for (const q of questions) {
    const a = answers[q.prop.id], p = q.prop;
    if (isBlank(a) || validateAnswer({ ...q, required: false }, a)) continue;
    switch (p.type) {
      case "title": title = str(a); break;
      case "text": out[p.id] = pv("text", (a as string).replace(/^\s+|\s+$/g, "")); break;
      case "number": { const v = numberAnswer(str(a), p.numberFormat); if (v) out[p.id] = v; break; }
      case "url": case "email": case "phone": out[p.id] = pv(p.type, str(a)); break;
      case "select": case "status": out[p.id] = pv(p.type, str(a)); break;
      case "multiSelect": out[p.id] = pv("multiSelect", [...new Set(a as string[])]); break;
      case "checkbox": out[p.id] = pv("checkbox", true); break;
      case "date": out[p.id] = pv("date", parseFormDate(str(a))!); break;
      case "place": { const raw = placeRaw(a as PlaceAnswer); if (raw) out[p.id] = pv("place", raw); break; }
    }
  }
  return { title, values: out };
}

export type SubmitResult = { ok: true; rowID: string } | { ok: false; errors: Record<string, string> };

/**
 * Formular absenden: prüfen, dann eine Zeile anlegen (ein Undo-Schritt). `guestRowID`: Antwort über den öffentlichen
 * Link, mit vorab vergebener Kennung (kommt dieselbe Anfrage noch einmal, entsteht keine zweite Zeile).
 */
export function submitForm(store: WorkspaceStore, view: DatabaseView, answers: FormAnswers, guestRowID?: string): SubmitResult {
  if (guestRowID !== undefined && store.blocks.has(guestRowID)) return { ok: true, rowID: guestRowID };
  const db = store.databases.get(view.databaseID);
  if (!db || db.locked) return { ok: false, errors: { "": "This database is locked" } };
  if (isRunsDatabase(store.blocks.get(db.blockID))) return { ok: false, errors: { "": "Based adds these pages itself" } };
  const questions = formQuestions(view, db);
  const errors = validateForm(questions, answers);
  if (Object.keys(errors).length) return { ok: false, errors };
  const { title, values: vals } = answersToRow(questions, answers);
  const rowID = addRow(store, db.id, { ...(title ? { title } : {}), values: vals, ...(guestRowID !== undefined ? { id: guestRowID, createdBy: formGuest, undoable: false } : {}) });
  // Lässt sich gerade nichts speichern, nimmt der Store die Zeile wieder zurück: Dann bleiben die Antworten stehen.
  return rowID && store.blocks.has(rowID) ? { ok: true, rowID } : { ok: false, errors: { "": "Couldn’t save the response" } };
}

// MARK: Öffentlicher Link

/** Was Leute mit dem Link sehen: Titel, Fragen und ihre Auswahl. Nie Antworten, andere Properties oder Kennungen der Datenbank. */
export interface PublicForm {
  title: string;
  description: string;
  questions: { id: string; type: string; name: string; required: boolean; description: string; percent?: boolean; options?: { id: string; name: string }[] }[];
}

/** Nimmt das Formular gerade Antworten an? Sonst warum nicht. */
export type FormState = "open" | "gone" | "locked" | "empty";

export function formState(store: WorkspaceStore, viewID: string): FormState {
  const view = store.views.get(viewID), db = view && store.databases.get(view.databaseID);
  if (!view || view.type !== "form" || !db || !store.blocks.has(db.blockID) || isTrashed(store, db.blockID)) return "gone";
  if (view.blockID !== db.blockID && (!store.blocks.has(view.blockID) || isTrashed(store, view.blockID))) return "gone";
  if (db.locked || isRunsDatabase(store.blocks.get(db.blockID))) return "locked";
  return formQuestions(view, db).length ? "open" : "empty";
}

export function publicForm(view: DatabaseView, db: Database): PublicForm {
  return {
    title: formTitle(view), description: formDescription(view, db),
    questions: formQuestions(view, db).map(({ prop, required, description }) => ({
      id: prop.id, type: prop.type, name: prop.name, required, description,
      ...(prop.type === "number" && prop.numberFormat === "percent" ? { percent: true } : {}),
      ...(["select", "status", "multiSelect"].includes(prop.type) ? { options: (prop.options ?? []).map((o) => ({ id: o.id, name: o.name })) } : {}),
    })),
  };
}

const MAX_TEXT = 10_000;
const MAX_LINE = 500;
// Steuer- und Richtungszeichen, die eine Zeile anders aussehen lassen, als sie ist; Zeilenumbruch und Tab bleiben.
const HIDDEN = /(?![\n\t])[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;

/**
 * Antworten aus dem Netz: nur bekannte Fragen, je Typ die richtige Form, begrenzte Länge. Was nicht passt, wird zum
 * Fehler an der Frage, damit nichts still verloren geht.
 */
export function readPublicAnswers(questions: readonly FormQuestion[], input: unknown): { answers: FormAnswers; errors: Record<string, string> } {
  const given = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const answers: FormAnswers = {}, errors: Record<string, string> = {};
  const line = (v: unknown, max: number) => typeof v === "string" && v.length <= max ? v.replace(HIDDEN, "") : undefined;
  for (const { prop } of questions) {
    const v = Object.hasOwn(given, prop.id) ? given[prop.id] : undefined;
    if (v === undefined || v === null) continue;
    let answer: FormAnswer | undefined;
    let problem = "This answer doesn’t fit the question";
    if (prop.type === "checkbox") answer = typeof v === "boolean" ? v : undefined;
    else if (prop.type === "multiSelect") answer = Array.isArray(v) && v.length <= 500 && v.every((x) => typeof x === "string") ? v as string[] : undefined;
    else if (prop.type === "place") {
      const p = typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
      const parts = p && (["name", "address", "lat", "lon"] as const).filter((k) => p[k] !== undefined).map((k) => [k, line(p[k], MAX_LINE)] as const);
      if (parts?.every(([, t]) => t !== undefined)) answer = Object.fromEntries(parts) as PlaceAnswer;
    } else {
      const max = prop.type === "text" ? MAX_TEXT : MAX_LINE;
      answer = line(v, max);
      if (typeof v === "string" && v.length > max) problem = `Use ${max.toLocaleString("en-US")} characters or fewer`;
      if (answer !== undefined && prop.type !== "text") answer = answer.replace(/\s+/g, " ");
      // Ein Link aus fremder Hand führt nur ins Web, nie in ein Programm oder Skript.
      if (prop.type === "url" && answer && /^\s*[a-z][a-z0-9+.-]*:/i.test(answer) && !/^\s*https?:\/\//i.test(answer)) { answer = undefined; problem = "Enter a link that starts with https://"; }
      // Uhrzeiten gälten in der Zone des Servers, nicht in der des Antwortenden: gefragt ist der Tag.
      if (prop.type === "date" && answer?.includes("T")) { answer = undefined; problem = "Enter a valid date"; }
    }
    if (answer === undefined) errors[prop.id] = problem;
    else answers[prop.id] = answer;
  }
  return { answers, errors };
}
