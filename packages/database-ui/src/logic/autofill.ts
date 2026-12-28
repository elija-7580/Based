// BSD-225 Teil 2: Datenbank-Property per AI ausfüllen (wie Swift BrainModel.autofill und Notions „AI autofill“).
// 14.12.2026 nach dem Muster der KI-Spalten von AppFlowy (AI Summary, AI Translate; AGPL-3.0-or-later, nur Aufbau):
// eigene Anweisung, Umfang (nur leere Zellen oder alle), erst Vorschlag je Zeile mit alt → neu, dann übernehmen.
// Rein bis auf `runAutofill`: Prompt je Zeile, Antwort → gespeicherter Wert. Die Shell liefert nur `write` (das
// eingestellte Modell oder die Skript-Engine in Tests). Alle Werte landen am Ende in EINEM Undo-Schritt.
import { isTrashed, loadRowContents, plainText, rowsOf, valueCase, titleOf, type Database, type PropertySchema, type PropertyValue, type WorkspaceStore } from "@based/core";

export const AUTOFILL_TYPES: ReadonlySet<string> = new Set(["text", "select", "status", "multiSelect", "checkbox"]);

export const AUTOFILL_SYSTEM =
  "You fill in one property of a database row in a notes app. Reply with the value only: no explanation, no quotes, no Markdown, no label.";

export interface AutofillWriter {
  write(system: string, prompt: string, signal: AbortSignal): Promise<string>;
  available(): boolean;
}

/** Text einer Zeile für den Prompt: Titel und Inhalt der Zeilenseite (gekürzt). */
export function rowContext(store: WorkspaceStore, rowID: string, max = 3000): string {
  const lines = [titleOf(store, rowID) || "Untitled"];
  const walk = (parent: string, depth: number) => {
    for (const id of store.children(parent)) {
      const b = store.blocks.get(id);
      if (!b || b.trashedAt !== undefined) continue;
      const t = plainText(b.text);
      if (t) lines.push(t);
      if (depth < 3) walk("b:" + id, depth + 1);
    }
  };
  walk("b:" + rowID, 0);
  const text = lines.join("\n");
  return text.length > max ? text.slice(0, max) + "…" : text;
}

const optionNames = (p: PropertySchema) => (p.options ?? []).map((o) => o.name);

export function autofillPrompt(p: PropertySchema, context: string, instruction?: string): string {
  const ask =
    p.type === "select" || p.type === "status" ? `Choose exactly one of: ${optionNames(p).join(", ")}. Reply with the option name only.`
    : p.type === "multiSelect" ? `Choose zero or more of: ${optionNames(p).join(", ")}. Reply comma-separated, or nothing.`
    : p.type === "checkbox" ? "Answer yes or no."
    : instruction?.trim() ? "Reply with the value only (one paragraph at most)." : "Reply with a short value (one line).";
  const how = instruction?.trim() ? `Instruction: ${instruction.trim()}\n` : "";
  return `Property: ${p.name}\n${how}${ask}\n\nRow:\n${context}`;
}

const clean = (s: string) => s.trim().replace(/^["'`]+|["'`.]+$/g, "").trim();

/** Antwort → gespeicherter Wert; `undefined` = nichts Brauchbares (Zeile bleibt, wie sie ist). */
export function autofillValue(p: PropertySchema, answer: string): PropertyValue | null | undefined {
  const a = clean(answer.split("\n").find((l) => l.trim()) ?? "");
  const byName = (n: string) => p.options?.find((o) => o.name.toLowerCase() === clean(n).toLowerCase());
  switch (p.type) {
    case "select": case "status": {
      const o = byName(a);
      return o ? ({ [p.type]: { _0: o.id } } as PropertyValue) : undefined;
    }
    case "multiSelect": {
      if (!a || /^(none|nothing|-)$/i.test(a)) return null;
      const ids = [...new Set(a.split(",").map((x) => byName(x)?.id).filter((x): x is string => !!x))];
      return ids.length ? ({ multiSelect: { _0: ids } } as PropertyValue) : undefined;
    }
    case "checkbox":
      return /^(y|yes|true|ja)\b/i.test(a) ? ({ checkbox: { _0: true } } as PropertyValue) : /^(n|no|false|nein)\b/i.test(a) ? ({ checkbox: { _0: false } } as PropertyValue) : undefined;
    case "text":
      return a ? ({ text: { _0: a } } as PropertyValue) : undefined;
    default:
      return undefined;
  }
}

/** `failed`/`error`: Zeilen ohne Antwort und der letzte Grund (nur gesetzt, wenn es welche gab). */
export interface AutofillProgress { done: number; total: number; filled: number; failed?: number; error?: string }

/** Fertige Anweisungen für Text-Spalten (wie AppFlowys AI Summary / AI Translate). */
export const AUTOFILL_PRESETS: readonly { label: string; instruction: string }[] = [
  { label: "Summarize", instruction: "Summarize the row in one sentence." },
  { label: "Translate", instruction: "Translate the row's title into English." },
  { label: "Key points", instruction: "List the three key points of the row, separated by semicolons." },
  { label: "Next step", instruction: "Name the next concrete step for this row in a few words." },
];

export interface AutofillOptions {
  /** `empty`: nur Zeilen ohne Wert (Standard, überschreibt nichts); `all`: jede Zeile. */
  scope: "empty" | "all";
  /** Eigene Anweisung (z. B. „Translate into German“); bei Auswahl-Spalten zusätzliche Richtschnur. */
  instruction?: string | undefined;
  /** Nur diese Zeilen (die beim Bestätigen genannten); fehlt es, alle der Datenbank. */
  rowIDs?: readonly string[] | undefined;
}

/** Ein Vorschlag für eine Zeile: Wert vorher und nachher als Text (für die Vorschau) und der neue Wert. `was`: was dabei gespeichert war; `databaseID`: für welche Datenbank gefragt wurde. */
export interface AutofillProposal { rowID: string; databaseID: string; title: string; before: string; after: string; value: PropertyValue | null; was: PropertyValue | undefined; /** Text der Zeile, für den gefragt wurde. */ context: string }

/** Wert einer Zelle als Text (Optionsnamen, ja/nein); leer = kein Wert. */
export function valueText(p: PropertySchema, v: PropertyValue | null | undefined): string {
  if (!v) return "";
  const raw = Object.values(v as Record<string, { _0?: unknown }>)[0]?._0;
  const name = (id: unknown) => p.options?.find((o) => o.id === id)?.name ?? "";
  switch (p.type) {
    case "select": case "status": return name(raw);
    case "multiSelect": return Array.isArray(raw) ? raw.map(name).filter(Boolean).join(", ") : "";
    case "checkbox": return raw === true ? "Yes" : raw === false ? "No" : "";
    default: return typeof raw === "string" ? raw : Array.isArray(raw) ? plainText(raw as never) : "";
  }
}

/**
 * Darf in diese Zelle (noch) geschrieben werden? Zwischen Frage und Antwort vergehen Sekunden bis Minuten: Zeile im
 * Papierkorb oder verschoben, Datenbank gesperrt, Spalte gelöscht oder mit anderem Typ, Option entfernt.
 */
function writable(store: WorkspaceStore, databaseID: string, p: PropertySchema, rowID: string, value: PropertyValue | null): boolean {
  const row = store.blocks.get(rowID);
  const db = row && row.trashedAt === undefined && row.parent === "d:" + databaseID ? store.databases.get(databaseID) : undefined;
  const live = db && !db.locked ? db.properties.find((x) => x.id === p.id) : undefined;
  if (!live || live.type !== p.type) return false;
  const c = value && valueCase(value);
  const ids = !c || c[0] === "text" || c[0] === "checkbox" ? [] : [c[1]].flat();
  return ids.every((id) => live.options?.some((o) => o.id === id));
}

/**
 * Steht in der Zeile noch, wonach gefragt wurde? Den Seiteninhalt führt der Store einer Datenbank nur auf Abruf: Ist er
 * nicht mehr da, zählt der Titel.
 */
function sameSource(store: WorkspaceStore, rowID: string, context: string): boolean {
  const now = rowContext(store, rowID);
  return now === context || (!store.children("b:" + rowID).length && context.startsWith((titleOf(store, rowID) || "Untitled") + "\n"));
}

/** Während der Inhalt kam, gelöscht oder in eine andere Datenbank gezogen? Dann geht nichts davon an ein Modell. */
const stillThere = (store: WorkspaceStore, rowID: string, parent: string) => store.blocks.get(rowID)?.parent === parent && !isTrashed(store, rowID);
const isEmpty = (p: PropertySchema, v: PropertyValue | undefined) => valueText(p, v).trim() === "" && !(p.type === "checkbox" && v);

/**
 * Vorschläge für die Zeilen (ohne Vorlagen) – schreibt nichts. Abbrechbar: was bis dahin kam, bleibt als Vorschlag.
 * Gleiche Werte (Modell sagt, was schon drin steht) sind kein Vorschlag.
 */
export async function proposeAutofill(store: WorkspaceStore, db: Database, p: PropertySchema, ai: AutofillWriter, signal: AbortSignal, opts: AutofillOptions = { scope: "all" }, onProgress?: (s: AutofillProgress) => void): Promise<AutofillProposal[]> {
  const wanted = opts.rowIDs && new Set(opts.rowIDs);
  const rows = rowsOf(store, db.id).filter((r) => r.props?.isTemplate !== true && (!wanted || wanted.has(r.id)) && (opts.scope === "all" || isEmpty(p, r.values?.[p.id])));
  const out: AutofillProposal[] = [];
  const s: AutofillProgress = { done: 0, total: rows.length, filled: 0 };
  onProgress?.({ ...s });
  for (const r of rows) {
    if (signal.aborted) break;
    try {
      await loadRowContents(store, [r.id]);
      if (signal.aborted) break;
      // Ändert jemand die Zeile während der Anfrage, gilt die Antwort dem alten Text: noch einmal fragen.
      for (let ask = 0; ask < 3; ask++) {
        if (!stillThere(store, r.id, r.parent)) break;
        const was = store.blocks.get(r.id)?.values?.[p.id], context = rowContext(store, r.id);
        const v = autofillValue(p, await ai.write(AUTOFILL_SYSTEM, autofillPrompt(p, context, opts.instruction), signal));
        if (rowContext(store, r.id) !== context) {
          if (ask < 2) continue;
          throw new Error("The row kept changing.");
        }
        const before = valueText(p, was), after = valueText(p, v);
        if (v !== undefined && after !== before) out.push({ rowID: r.id, databaseID: db.id, title: titleOf(store, r.id) || "Untitled", before, after, value: v, was, context });
        break;
      }
    } catch (e) {
      if (signal.aborted) break;
      s.failed = (s.failed ?? 0) + 1;
      s.error = e instanceof Error ? e.message : String(e);
    }
    s.done++;
    onProgress?.({ ...s, filled: out.length });
  }
  return out;
}

/** Übernimmt die gewählten Vorschläge in EINEM Undo-Schritt; gibt zurück, wie viele Zeilen geändert wurden. Eine Zelle,
 * die seit dem Vorschlag jemand geändert hat, behält ihren Wert, ebenso eine Zeile, deren Text jetzt ein anderer ist. */
export function applyAutofill(store: WorkspaceStore, p: PropertySchema, proposals: readonly AutofillProposal[]): number {
  const live = proposals.filter((x) => writable(store, x.databaseID, p, x.rowID, x.value) && sameSource(store, x.rowID, x.context)
    && JSON.stringify(store.blocks.get(x.rowID)?.values?.[p.id] ?? null) === JSON.stringify(x.was ?? null));
  if (!live.length) return 0;
  store.transact("Autofill with AI", (tx) => {
    for (const { rowID, value } of live) {
      tx.update(rowID, (x) => {
        const values = { ...(x.values ?? {}) };
        if (value === null) delete values[p.id];
        else values[p.id] = value;
        if (Object.keys(values).length) x.values = values;
        else delete x.values;
      });
    }
  });
  return live.length;
}

/** Füllt die Property für alle Zeilen (ohne Vorlagen) ohne Vorschau. Abbrechbar; geschrieben wird am Ende in einem Schritt. */
export async function runAutofill(store: WorkspaceStore, db: Database, p: PropertySchema, ai: AutofillWriter, signal: AbortSignal, onProgress?: (s: AutofillProgress) => void): Promise<AutofillProgress> {
  let last: AutofillProgress = { done: 0, total: 0, filled: 0 };
  const proposals = await proposeAutofill(store, db, p, ai, signal, { scope: "all" }, (s) => { last = s; onProgress?.(s); });
  return { ...last, filled: applyAutofill(store, p, proposals) };
}

// MARK: KI-Spalte füllt neue Zeilen selbst (14.12.2026)
// Eine Spalte mit `autofill.auto` füllt jede Zeile, die nach dem Einschalten (`since`) angelegt wurde, sobald sie einen
// Titel hat, ihre Zelle leer ist und sie kurz nicht mehr bearbeitet wurde. Ohne Vorschau, aber als eigener Undo-Schritt
// je Zeile. Wer die Zelle danach leert, bekommt sie nicht erneut gefüllt, solange die App läuft (`attempted`).

/** So lange (Swift-Sekunden) muss eine Zeile ruhen, bevor die KI sie füllt – sonst schriebe sie mitten ins Tippen. */
export const AUTO_FILL_IDLE = 2;

/** Spalten, die neue Zeilen selbst füllen. */
export const autoFillProperties = (db: Database): PropertySchema[] =>
  db.properties.filter((p) => p.autofill?.auto === true && AUTOFILL_TYPES.has(p.type));

/** Was jetzt zu füllen ist: je Zeile und Spalte ein Paar. Rein, für Tests und die Ansicht. */
export function autoFillCandidates(store: WorkspaceStore, db: Database, now: number, attempted: ReadonlySet<string> = new Set()): { rowID: string; p: PropertySchema }[] {
  const props = autoFillProperties(db);
  if (!props.length) return [];
  const out: { rowID: string; p: PropertySchema }[] = [];
  for (const r of rowsOf(store, db.id)) {
    if (r.props?.isTemplate === true || r.trashedAt !== undefined) continue;
    if (!plainText(r.text).trim() || now - r.updatedAt < AUTO_FILL_IDLE) continue;
    for (const p of props) {
      if (r.createdAt < (p.autofill?.since ?? Infinity)) continue;
      if (attempted.has(`${r.id}:${p.id}`) || !isEmpty(p, r.values?.[p.id])) continue;
      out.push({ rowID: r.id, p });
    }
  }
  return out;
}

/** Füllt eine Zelle (ein Undo-Schritt); `true`, wenn ein Wert geschrieben wurde. Überschreibt nie einen Wert, der
 *  inzwischen jemand eingetragen hat, und nichts mehr, wenn die Spalte neue Zeilen nicht mehr selbst füllt.
 *  `"changed"`: Die Zeile wurde währenddessen geändert, die Antwort gilt nicht mehr. */
export async function autoFillCell(store: WorkspaceStore, p: PropertySchema, rowID: string, ai: AutofillWriter, signal: AbortSignal): Promise<boolean | "changed"> {
  const asked = store.blocks.get(rowID)?.parent ?? "";
  await loadRowContents(store, [rowID]);
  if (signal.aborted || !stillThere(store, rowID, asked)) return false;
  const context = rowContext(store, rowID), was = JSON.stringify(store.blocks.get(rowID)?.values?.[p.id] ?? null);
  const answer = await ai.write(AUTOFILL_SYSTEM, autofillPrompt(p, context, p.autofill?.instruction), signal);
  const v = autofillValue(p, answer);
  const row = store.blocks.get(rowID);
  const live = store.databases.get(asked.slice(2))?.properties.find((x) => x.id === p.id);
  if (p.autofill?.auto && (!live?.autofill?.auto || live.autofill.instruction !== p.autofill.instruction)) return live?.autofill?.auto ? "changed" : false;
  // Der Rohwert zählt, nicht sein Text: Eine eben erst angelegte Option kennt `p` noch nicht.
  if (JSON.stringify(row?.values?.[p.id] ?? null) !== was) return false;
  if (row && !signal.aborted && rowContext(store, rowID) !== context) return "changed";
  if (v === undefined || v === null || signal.aborted || !row || !asked.startsWith("d:") || !writable(store, asked.slice(2), p, rowID, v) || !isEmpty(p, row.values?.[p.id])) return false;
  store.transact(`Fill ${p.name} with AI`, (tx) => {
    tx.update(rowID, (x) => { x.values = { ...(x.values ?? {}), [p.id]: v }; });
  });
  return true;
}
