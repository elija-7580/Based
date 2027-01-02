// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was jemand eingegeben hat, als Zeilen für eine Seite „Recovered: …“: je Feld eine, mit dem Namen der Spalte davor und so,
// wie es dort stand. `exact` verlangt, dass alles vollständig dasteht; sonst kommt das Nächstbeste auf die Seite.
import { formatDateCell, formatNumber, percentShown, personLabel, plainText, sameJSON, titleOf, values as cellValues, type Block, type PropertySchema, type RichText, type WorkspaceStore } from "@based/core";
import { MANAGED } from "./splitEdit.js";

export type Line = Pick<Block, "type" | "text" | "props">;
type Fields = Record<string, unknown>;
interface Asset { id: string; name: string; mime?: string }
interface FileValue { name: string; asset?: Asset; url?: string }

const LABELS: Record<string, string> = { caption: "Caption", expression: "Formula", url: "Link", icon: "Icon", buttonLabel: "Button" };
/** Aussehen und Verweise auf andere Records: Hier bleibt der gespeicherte Stand, niemand hat etwas geschrieben. */
const LAYOUT: ReadonlySet<string> = new Set(["isOpen", "checked", "color", "language", "wrap", "codeView", "height", "width", "ratio", "toggleable", "tableColumns", "tableHeaderRow", "tableHeaderColumn",
  "tableColumnWidths", "tableColumnColors", "cellColors", "databaseID", "viewIDs", "linkTarget", "syncSource", "format", "isTemplate", "teamspace", "meetingSection", "meetingTime", "bookmark"]);
const MEDIA: ReadonlySet<string> = new Set(["image", "video", "audio", "pdf", "file"]);

/** Zahl wie in der Spalte. Zeigt das Format nicht alle Stellen, steht der genaue Wert dahinter. */
export function numberLine(n: number, format?: string): string {
  const shown = formatNumber(n, format), exact = format === "percent" ? `${percentShown(n)}%` : String(n);
  const read = (text: string) => Number(text.replace(/[^\d.eE+-]/g, ""));
  return read(shown) === read(exact) ? shown : `${shown} (${exact})`;
}

const mediaType = ({ name, mime = "" }: Asset): string =>
  ["image", "video", "audio"].find((kind) => mime.startsWith(`${kind}/`)) ?? (mime === "application/pdf" || /\.pdf$/i.test(name) ? "pdf" : "file");
const assetLine = (asset: Asset, type = mediaType(asset)): Line => ({ type, props: { asset } }) as Line;
const textLine = (text: RichText, label = ""): Line[] => {
  if (plainText(text).trim() === "") return [];
  return [{ type: "text", text: label ? [{ t: `${label}: ` }, ...(typeof text === "string" ? [{ t: text }] : text)] : text }];
};

/** Zellwerte, die als Text vollständig sind. */
function plainValue(kind: string, value: unknown, property: PropertySchema | undefined): unknown {
  const option = (id: unknown) => property?.options?.find((o) => o.id === id)?.name;
  switch (kind) {
    case "number": return numberLine(value as number, property?.numberFormat);
    case "select": case "status": return option(value);
    case "text": case "url": case "email": case "phone": return value;
    default: return undefined;
  }
}

/** Zeigt das Format der Spalte Jahr, Monat, Tag oder die Uhrzeit nicht, steht der ganze Zeitpunkt dabei. */
function dateLine(value: cellValues.DateValue, property: PropertySchema | undefined): string {
  const shown = formatDateCell(value, property), format = property?.dateFormat?.replace(/\[[^\]]*\]/g, "");
  const needed = [/YYYY/, /M/, /D/, ...(value.includeTime ? [/H|h.*a|a.*h/i, /m/] : [])];
  return format === undefined || needed.every((part) => part.test(format)) ? shown : `${shown} (${formatDateCell(value, undefined)})`;
}

/** Die übrigen Zellwerte, so gut es als Text geht. */
function shownValue(store: WorkspaceStore, kind: string, value: unknown, property: PropertySchema | undefined): RichText {
  const names = (ids: unknown, name: (id: string) => string | undefined) => (ids as string[]).map((id) => name(id) ?? id).join(", ");
  switch (kind) {
    case "multiSelect": return names(value, (id) => property?.options?.find((o) => o.id === id)?.name);
    case "person": return names(value, personLabel);
    case "checkbox": return value ? "Yes" : "No";
    case "date": return dateLine(value as cellValues.DateValue, property);
    case "place": return cellValues.placeDisplay(value as string);
    case "relation": return (value as string[]).flatMap((id, i) => [...(i ? [{ t: ", " }] : []), { t: titleOf(store, id) || "Untitled", mention: { page: { _0: id } } }]) as RichText;
    default: return typeof value === "string" ? value : JSON.stringify(value) ?? "";
  }
}

const fileLines = (files: readonly FileValue[], label: string): Line[] => files.flatMap((f) => [
  ...textLine(f.url ? [{ t: f.name || f.url, m: { link: f.url } }] : f.name, label),
  ...(f.asset ? [assetLine(f.asset)] : []),
]);

function valueLines(store: WorkspaceStore, value: unknown, property: PropertySchema | undefined, exact: boolean): Line[] | undefined {
  const cases = Object.entries((value ?? {}) as Fields), [kind, inner] = (cases[0] ?? []) as [string?, Fields?];
  if (!kind || !inner) return exact ? undefined : [];
  const only = cases.length === 1 && Object.keys(inner).length === 1, label = property?.name ?? "", plain = plainValue(kind, inner._0, property) as RichText | undefined;
  if (exact) return only && property && plain !== undefined ? textLine(plain, label) : undefined;
  // Die Nummer vergibt Based selbst.
  if (kind === "uniqueID") return [];
  try {
    if (kind === "files") return fileLines(inner._0 as FileValue[], label);
    return textLine(plain ?? shownValue(store, kind, inner._0, property), label);
  } catch {
    return textLine(JSON.stringify(value), label); // Form einer neueren Version
  }
}

function propLines(key: string, value: unknown, type: string): Line[] {
  const { asset, url, emoji, symbol } = (typeof value === "object" && value !== null ? value : {}) as { asset?: unknown; url?: unknown; emoji?: string; symbol?: string };
  // Ein Symbol oder Titelbild nennt seine Datei selbst (`asset`), ein Titelbild als Fall (`{ asset: { _0 } }`).
  const inner = (v: unknown) => (v as { _0?: unknown } | undefined)?._0 ?? v;
  if (key === "asset") return [assetLine(value as Asset, MEDIA.has(type) ? type : undefined)];
  if (key === "cover" || key === "icon") {
    if (asset) return [assetLine(inner(asset) as Asset, "image")];
    const text = typeof value === "string" ? value : (inner(url) as string | undefined) ?? emoji ?? symbol;
    return text ? textLine(text, key === "cover" ? "Cover" : LABELS.icon) : [];
  }
  if (LABELS[key]) return textLine(key === "caption" || typeof value === "string" ? (value as RichText) : JSON.stringify(value), LABELS[key]);
  return textLine(JSON.stringify(value), key);
}

/**
 * Was `ours` anders zeigt als `now`, je Feld. Steht ein Feld noch wie in `before`, hat niemand es eingegeben. `exact`:
 * `undefined`, sobald etwas davon geleert ist oder nicht vollständig auf die Seite passt.
 */
export function recoveredLines(store: WorkspaceStore, before: Block | undefined, ours: Block, now: Block | undefined, exact: boolean): Line[] | undefined {
  const typed = (at: (b: Block) => unknown, skip: (key: string) => boolean) => {
    const [was, mine, there] = [before, ours, now].map((b) => ((b && at(b)) ?? {}) as Fields) as [Fields, Fields, Fields];
    return Object.keys({ ...was, ...mine }).filter((k) => !skip(k) && !sameJSON(mine[k], was[k]) && !sameJSON(mine[k], there[k]));
  };
  const lines: Line[] = [];
  /** `false`: So vollständig, wie verlangt, steht es nicht da. */
  const add = (more: Line[] | undefined) => { lines.push(...(more ?? [])); return !exact || !!more?.length; };
  for (const k of typed((b) => b, (key) => MANAGED.has(key) || key === "values" || key === "props")) {
    if (k === "text" ? !add(textLine(ours.text ?? "")) : exact) return undefined;
  }
  const schema = ours.parent.startsWith("d:") ? store.databases.get(ours.parent.slice(2))?.properties : undefined;
  for (const k of typed((b) => b.values, () => false)) {
    if (!add(valueLines(store, ours.values?.[k], schema?.find((p) => p.id === k), exact))) return undefined;
  }
  for (const k of typed((b) => b.props, (key) => key === "isOpen")) {
    const value = ours.props?.[k as keyof NonNullable<Block["props"]>] as unknown;
    if (k === "cells") {
      const [was, mine, there] = [before, ours, now].map((b) => b?.props?.cells ?? []) as [RichText[], RichText[], RichText[]];
      if (exact && (mine.length !== was.length || mine.length !== there.length)) return undefined;
      for (const [i, cell] of mine.entries()) if (!sameJSON(cell, was[i]) && !sameJSON(cell, there[i]) && !add(textLine(cell ?? ""))) return undefined;
    } else if (exact) {
      if (!["caption", "expression", "url", "icon"].includes(k) || (k !== "caption" && typeof value !== "string") || !add(textLine(value as RichText, LABELS[k]))) return undefined;
    } else if (value !== undefined && !LAYOUT.has(k)) add(propLines(k, value, ours.type));
  }
  return lines;
}
