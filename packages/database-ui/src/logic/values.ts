// BSD-155: Werte zwischen Zellen-Editoren und dem Speicherformat umwandeln (rein, ohne React).
import { blockCommands, editMentions, numberAnswer, mentionSource, mentionValue, percentShown, personRef, plainText, pv, valueCase, values, type Block, type DateValue, type PropertySchema, type PropertyValue, type RichText } from "@based/core";

export { parseNumberInput } from "@based/core";

const { fromJSDate, toJSDate } = values;

const pad = (n: number) => String(n).padStart(2, "0");

/** Swift-Datum → Wert für `<input type="date|datetime-local">` (lokale Zeit). */
export function toInputValue(seconds: number, includeTime: boolean): string {
  const d = toJSDate(seconds);
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return includeTime ? `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
}

/** Wert eines Datums-Inputs → Swift-Datum (lokale Zeit); `undefined` bei leer/ungültig. */
export function fromInputValue(s: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(s.trim());
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  return Number.isNaN(d.getTime()) ? undefined : fromJSDate(d);
}

export const TEXT_LIKE = new Set(["title", "text", "url", "email", "phone", "place", "number"]);

/** Inhalt, mit dem ein Text-Editor startet. */
export function editText(row: Block, p: PropertySchema): string {
  if (p.type === "title") return plainText(row.text);
  const c = valueCase(row.values?.[p.id]);
  if (!c) return "";
  // Abnahme G-3: Erwähnungen stehen im Feld in der Klartextform `[Titel](based://<art>/<id>)`, wie in Kommentaren.
  if (c[0] === "text") return p.type === "text" ? mentionSource(c[1] as Block["text"]) : plainText(c[1] as Block["text"]);
  // BSD-564: Prozent wird bearbeitet, wie es dasteht (25), gespeichert bleibt der Anteil (0.25)
  if (c[0] === "number") return p.numberFormat === "percent" ? String(percentShown(c[1] as number)) : String(c[1]);
  if (c[0] === "place") {
    const raw = String(c[1]);
    try {
      const j = JSON.parse(raw) as { name?: string; address?: string };
      if (raw.trim().startsWith("{")) return j.address ?? j.name ?? raw;
    } catch { /* kein JSON */ }
    return raw;
  }
  return typeof c[1] === "string" ? c[1] : "";
}

/** Rich Text einer Textzelle, wie er gespeichert ist. */
export const storedText = (row: Block, p: PropertySchema): RichText | undefined => {
  const c = p.type === "text" ? valueCase(row.values?.[p.id]) : undefined;
  return c?.[0] === "text" ? (c[1] as RichText) : undefined;
};

/** Neuer Titel einer Zeile; Formatierung außerhalb der geänderten Stelle bleibt (Issue 677). */
export const editedTitle = (row: Block, next: string): RichText =>
  typeof row.text === "object" ? blockCommands.toRichText(blockCommands.editPlainText(blockCommands.runsOf(row.text), next)) : next;

/**
 * Eingabe eines Text-Editors → gespeicherter Wert (`null` = leeren, `undefined` = ungültig, nichts tun). `old`: der
 * Text, den das Feld bearbeitet hat; seine Formatierung, Links und Erwähnungen außerhalb der Änderung bleiben.
 */
export function parseTextInput(type: string, s: string, numberFormat?: string, old?: RichText): PropertyValue | null | undefined {
  const t = type === "text" || type === "title" ? s : s.trim();
  if (t === "") return null;
  if (type === "number") return numberAnswer(t, numberFormat);
  // Text mit Erwähnung wird Rich Text mit Link (vorhandene Form); ohne bleibt es der String wie bisher.
  if (type === "text") return pv("text", old === undefined ? mentionValue(t) : editMentions(old, t));
  return pv(type === "title" ? "text" : type, t);
}

/** Datum mit geänderter Start-/Endzeit, Zeit an/aus. */
export function withDate(d: DateValue | undefined, patch: { start?: number; end?: number | undefined; includeTime?: boolean }): DateValue {
  const base: DateValue = d ? { ...d } : { start: fromJSDate(new Date(new Date().setHours(0, 0, 0, 0))), includeTime: false };
  const next: DateValue = { ...base };
  if (patch.start !== undefined) next.start = patch.start;
  if (patch.includeTime !== undefined) next.includeTime = patch.includeTime;
  if ("end" in patch) {
    if (patch.end === undefined) delete next.end;
    else next.end = patch.end;
  }
  // Ein Zeitraum läuft nie rückwärts: das Ende, das man nicht angefasst hat, rückt mit.
  if (next.end !== undefined && next.end < next.start) {
    if (patch.end !== undefined && patch.start === undefined) next.start = next.end;
    else next.end = next.start;
  }
  return next;
}

export const storedDate = (row: Block, p: PropertySchema): DateValue | undefined => {
  const c = valueCase(row.values?.[p.id]);
  return c?.[0] === "date" ? (c[1] as DateValue) : undefined;
};
export const storedIDs = (row: Block, p: PropertySchema, kind: string): string[] => {
  const c = valueCase(row.values?.[p.id]);
  return c?.[0] === kind && Array.isArray(c[1]) ? (c[1] as string[]) : [];
};
export const storedString = (row: Block, p: PropertySchema, kind: string): string | undefined => {
  const c = valueCase(row.values?.[p.id]);
  return c?.[0] === kind && typeof c[1] === "string" ? c[1] : undefined;
};
/** Eine Datei der Files-&-Media-Property: Link (`url`) oder hochgeladen (`asset`, wie Swift). */
export interface StoredFile { name: string; url?: string; asset?: { id: string; name: string; size?: number; mime?: string } }

export const storedFiles = (row: Block, p: PropertySchema): StoredFile[] => {
  const c = valueCase(row.values?.[p.id]);
  return c?.[0] === "files" && Array.isArray(c[1]) ? (c[1] as StoredFile[]) : [];
};

/** Status einer Zeile (erste Status-Spalte der Datenbank) für den Kreis in Timeline und Kalender; ohne Wert keiner. */
export function rowStatus(db: { properties: readonly PropertySchema[] }, row: Block): { prop: PropertySchema; option: NonNullable<PropertySchema["options"]>[number] } | undefined {
  const prop = db.properties.find((x) => x.type === "status");
  const c = prop ? valueCase(row.values?.[prop.id]) : undefined;
  const option = prop && c?.[0] === "status" ? prop.options?.find((o) => o.id === c[1]) : undefined;
  return prop && option ? { prop, option } : undefined;
}

/** Ton (CSS-Klasse) für eine Options-Farbe; nur Token-Flächen, kein Marker (der bedeutet „Agent“). */
export function optionTone(color: string | null | undefined): string {
  switch ((color ?? "default").replace(/Background$/, "")) {
    case "blue": return "blue";
    case "green": return "green";
    case "red": return "red";
    case "orange": case "brown": case "yellow": return "orange";
    case "pink": case "purple": return "pink";
    default: return "gray";
  }
}

/**
 * Standard für den Agent-Strich: zuletzt von einem Agenten bearbeitet (`updatedBy` „agent…“ oder „based“).
 * Die Shell kann das mit `isAgentEdit` ersetzen (z. B. „seit dem letzten Blick geändert“).
 */
export function defaultIsAgentEdit(row: Block): boolean {
  const by = row.updatedBy?.toLowerCase();
  return by !== undefined && (by.startsWith("agent") || by === "based");
}

/** URL mit Schema (Links in Zellen). */
export const hrefOf = (u: string) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : "https://" + u);
/** Link im Text einer Zelle: nur Web, Mail und Telefon; anderes (`javascript:` aus einem Import) ist kein Link. */
export const webHref = (u: string): string | undefined => { const href = hrefOf(u.trim()); return /^(https?|mailto|tel):/i.test(href) ? href : undefined; };

/**
 * BSD-216: Personen zur Auswahl – alle, die in dieser Datenbank schon in einer Personen-Property stehen, plus die
 * Namen, die die Shell kennt (Agent Brain „People“), gefiltert nach der Eingabe, ohne die schon gewählten.
 */
export function personSuggestions(rows: readonly Block[], props: readonly PropertySchema[], known: readonly string[], query: string, exclude: readonly string[], limit = 8): string[] {
  const seen = new Map<string, string>();
  const add = (n: string) => { const t = n.trim(); if (t && t !== "me" && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t); };
  for (const r of rows) for (const p of props) if (p.type === "person") storedIDs(r, p, "person").filter((id) => !personRef(id)).forEach(add);
  known.forEach(add);
  const q = query.trim().toLowerCase();
  const skip = new Set(exclude.map((x) => x.toLowerCase()));
  return [...seen.values()].filter((n) => !skip.has(n.toLowerCase()) && (!q || n.toLowerCase().includes(q))).sort((a, b) => a.localeCompare(b)).slice(0, limit);
}
