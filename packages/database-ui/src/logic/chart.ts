// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was ein Diagramm zeigt: Werte, Farben und Beschriftung. Der Browser (layouts/Chart.tsx) und die iPhone-App
// (layouts/SystemViews.tsx) zeichnen dieselben Punkte.
import { chartNumber, chartPoints, formatNumber, propertyOf, type Block, type ChartPoint, type Database, type DatabaseView, type PropertySchema, type QueryEngine } from "@based/core";
import { optionTone } from "./values.js";

export type ChartConfig = NonNullable<DatabaseView["chart"]>;
export const DEFAULT_CHART: ChartConfig = { kind: "bar", aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false };
// Notion/Swift: small / medium / large / extra_large („xlarge“ aus älteren TS-Ständen gilt weiter)
const HEIGHTS: Record<string, number> = { small: 200, medium: 300, large: 420, extra_large: 560, xlarge: 560 };

const CYCLE = ["blue", "green", "orange", "pink", "red", "gray"];
export function themedPoints(pts: ChartPoint[], theme: string | undefined): ChartPoint[] {
  if (!theme || theme === "auto") return pts;
  if (theme === "colorful") return pts.map((p, i) => ({ ...p, color: CYCLE[i % CYCLE.length]! }));
  return pts.map((p) => ({ ...p, color: theme }));
}

export interface ChartData {
  config: ChartConfig; yProp: PropertySchema | undefined; height: number;
  /** Ohne gewähltes Farbschema: Balken in einer ruhigen Farbe, Kreisstücke gedämpft. */
  calm: boolean;
  points: ChartPoint[];
  /** Nur bei „Number“. */
  number: number | undefined;
  fmt: (n: number) => string;
}

const YEAR = /^(19|20)\d{2}$/;

/** Diese Typen liefern Zahlen zum Gruppieren. Eine laufende Nummer oder ein Name mit Ziffern bleibt, wie er ist. */
const NUMBER_AXES = ["number", "formula", "rollup"];
const AMOUNTS = ["sum", "average", "min", "max", "median"];
const isNumber = (p: ChartPoint) => p.key.startsWith("n:");

/** Beschriftungen einer Zahlenachse: nur Jahreszahlen ohne Komma, sonst alle gruppiert. „Empty“, „Other“ und Texte einer Formel zählen nicht. */
function groupedLabels(points: ChartPoint[]): ChartPoint[] {
  if (points.every((p) => !isNumber(p) || YEAR.test(p.label))) return points;
  return points.map((p) => (isNumber(p) ? { ...p, label: p.label.replace(/^-?\d+/, (n) => n.replace(/\B(?=(\d{3})+$)/g, ",")) } : p));
}

/** Was gerundet null ergibt, steht ohne Minus da, auch mit Einheit („-€0.00“). */
const withoutNegativeZero = (text: string) => (/^-\D*0(\.0+)?\D*$/.test(text) ? text.slice(1) : text);

const numberOf = (p: ChartPoint) => Number(p.key.slice(2));

/** Darunter und ab hier schreibt auch JavaScript eine Zahl mit Exponent statt mit allen Nullen. */
const PLAIN_FROM = 1e-6;
const EXPONENT_FROM = 1e21;

/** Der ungerundete Wert einer Gruppe in der Einheit ihres Formats. */
function exactLabel(n: number, format: string | undefined, grouped: boolean, exponent: boolean): string {
  const [, unit = "", zero = "0"] = /^(\D*)([\d.]+)/.exec(formatNumber(0, format)) ?? [];
  const short = exponent || Math.abs(n) >= EXPONENT_FROM || (n !== 0 && Math.abs(n) < PLAIN_FROM);
  // Hundertfach rechnet erst die Formatierung: Selbst malgenommen verlöre eine lange Zahl Stellen oder würde unendlich.
  return withoutNegativeZero((n < 0 ? "-" : "") + unit + Math.abs(n).toLocaleString("en-US", {
    style: format === "percent" ? "percent" : "decimal", useGrouping: grouped, maximumFractionDigits: 20,
    ...(short ? { notation: "scientific" as const } : { minimumFractionDigits: zero.split(".")[1]?.length ?? 0 }),
  }));
}

/** Was mehr als einmal dasteht. */
function repeated(points: readonly ChartPoint[]): Set<string> {
  const seen = new Set<string>(), twice = new Set<string>();
  for (const { label } of points) (seen.has(label) ? twice : seen).add(label);
  return twice;
}

/** Der Text in Anführungszeichen, in weiteren, solange ein Text daneben schon so heißt. */
function quoted(label: string, taken: ReadonlySet<string>): string {
  const next = `“${label}”`;
  return taken.has(next) ? quoted(next, taken) : next;
}

/**
 * Hießen zwei Zahlen gerundet gleich, nennen beide ihren genauen Wert in derselben Einheit: „-¥0.4“ und „¥0“, nicht zweimal
 * „¥0“. Reichen die Nachkommastellen nicht, steht der Wert mit Exponent da. Ein Text einer Formel, der wie eine Zahl daneben
 * aussieht, steht in Anführungszeichen.
 */
function distinctLabels(points: ChartPoint[], format: string | undefined): ChartPoint[] {
  const grouped = format ? format !== "number" : points.some((p) => isNumber(p) && !YEAR.test(p.label));
  const named = [false, true].reduce((current, exponent) => {
    const twice = repeated(current.filter(isNumber));
    if (!twice.size) return current;
    // Null ist schon genau und bleibt, wie sie ist.
    return current.map((p) => (isNumber(p) && twice.has(p.label) && numberOf(p) !== 0 ? { ...p, label: exactLabel(numberOf(p), format, grouped, exponent) } : p));
  }, points);
  const numbers = new Set(named.filter(isNumber).map((p) => p.label)), taken = new Set(named.map((p) => p.label));
  return named.map((p) => {
    if (isNumber(p) || !numbers.has(p.label)) return p;
    const label = quoted(p.label, taken);
    // Ein Datum und ein Text können beide so heißen wie die Zahl.
    taken.add(label);
    return { ...p, label };
  });
}

export function chartData(engine: QueryEngine, rows: Block[], db: Database, view: DatabaseView): ChartData {
  const config = view.chart ?? DEFAULT_CHART;
  const yProp = config.yPropertyID ? propertyOf(db, config.yPropertyID) : undefined;
  // Eine Anzahl trägt nicht die Einheit dessen, was sie zählt: drei Zeilen, nicht „€3.00“.
  const format = (AMOUNTS.includes(config.aggregate) ? yProp?.numberFormat : undefined) ?? "numberWithCommas";
  const raw = config.kind === "number" ? [] : chartPoints(engine, rows, db, config);
  const number = config.kind === "number" ? chartNumber(engine, rows, db, config) : undefined;
  const xProp = config.xPropertyID ? propertyOf(db, config.xPropertyID) : undefined;
  // Erst nach dem Sortieren gruppieren. Die Dezimalstellen unterscheiden benachbarte Gruppen.
  const points = distinctLabels((xProp && NUMBER_AXES.includes(xProp.type) && !xProp.numberFormat ? groupedLabels(raw) : raw)
    .map((p) => (isNumber(p) ? { ...p, label: withoutNegativeZero(p.label) } : p)), xProp?.numberFormat);
  // Das kleinste, größte oder mittlere aus lauter Jahren ist wieder ein Jahr, eine Summe oder Anzahl nicht.
  const values = number === undefined ? points.map((p) => p.value) : [number];
  const years = !!yProp && !yProp.numberFormat && ["min", "max", "median"].includes(config.aggregate) && values.every((n) => YEAR.test(String(n)));
  return {
    config, yProp, calm: (config.colorTheme ?? "auto") === "auto", height: HEIGHTS[config.height ?? "medium"] ?? 300,
    // Prozent wird in der Anzeige gerundet (der Wert ist ein Anteil – vorab auf zwei Stellen runden schnitte ihn ab)
    fmt: (n) => withoutNegativeZero(formatNumber(format === "percent" ? n : Math.round(n * 100) / 100, years && YEAR.test(String(n)) ? "number" : format)),
    points: themedPoints(points, config.colorTheme),
    number,
  };
}

/**
 * Skala eines Balken- oder Liniendiagramms: von der kleinsten Zahl (höchstens null) bis zur größten. `at` ist die Stelle
 * eines Werts darauf, 0 bis 1; `zero` die der Nulllinie. Ohne negative Werte steht null am Anfang.
 */
export function chartScale(points: readonly ChartPoint[]): { below: boolean; zero: number; at: (v: number) => number } {
  const all = points.map((p) => p.value).filter(Number.isFinite);
  const min = Math.min(0, ...all), below = min < 0, max = Math.max(below ? 0 : 1, ...all);
  const at = (v: number) => (Number.isFinite(v) ? (v - min) / (max - min) : v > 0 ? 1 : below ? -min / (max - min) : 0);
  return { below, zero: at(0), at };
}

export const numberLabel = (d: ChartData) => (d.yProp ? `${d.config.aggregate} of ${d.yProp.name}` : "Count");
/** Summe in der Mitte eines Donuts. Was keine Zahl ist (null durch null), zählt nicht mit. */
export const chartTotal = (points: readonly ChartPoint[]) => points.reduce((a, p) => a + (p.value > 0 ? p.value : 0), 0);
export const pointTone = (p: ChartPoint) => (p.color ? optionTone(p.color) : "ink");

/** Farben der Kreisstücke ohne eigene Farbe, in der Reihenfolge von `.tone-cycle-…` (styles.css). */
const SLICES = ["ink", "blue", "green", "orange", "pink", "gray"];

export interface SystemMark { id: string; label: string; value: number; text: string; /** `calm`, `ink`, `gray`, `blue`, `pink`, `orange`, `green` oder `red`. */ tone: string }
export interface SystemChart {
  kind: "bar" | "horizontalBar" | "line" | "area" | "pie" | "donut" | "number"; height: number;
  /** Werte stehen an den Marken; Legende neben Kreis und Donut. */
  values: boolean; legend: boolean; /** Kreisstücke gedämpft. */ soft?: true;
  marks: SystemMark[]; total?: string; number?: { text: string; label: string }; caption?: string;
  /** Es gibt mehr Werte, als hier stehen, oder nichts, was sich zeichnen lässt. */ note?: string;
}

/** Mehr Marken kann auf einem Telefon niemand lesen, und die Hülle bekommt nie eine je Zeile. */
export const MARKS = 200;
/** So groß darf ein Wert höchstens werden, damit auch die Summe aller Marken endlich bleibt. */
const LARGEST = 1e300;
const KINDS = new Set(["bar", "horizontalBar", "line", "area", "pie", "donut", "number"]);

export function describeChart(d: ChartData): SystemChart {
  const kind = (KINDS.has(d.config.kind) ? d.config.kind : "bar") as SystemChart["kind"], round = kind === "pie" || kind === "donut";
  const tone = (p: ChartPoint, i: number) => (round ? (p.color ? pointTone(p) : SLICES[i % SLICES.length]!) : d.calm ? "calm" : pointTone(p));
  // Ist ein Wert größer, schrumpfen alle im selben Maß: Abgeschnitten wären 1e300 und 1e301 gleich groß.
  // Ein Kreis zeichnet nur, was über null liegt: Bei sehr vielen Werten gehen die vor.
  const drawn = round && d.points.length > MARKS ? d.points.filter((p) => p.value > 0) : d.points;
  const shown = drawn.slice(0, MARKS), finite = (n: number) => (Number.isFinite(n) ? n : 0);
  const most = shown.reduce((m, p) => Math.max(m, Math.abs(finite(p.value))), 0), scale = most > LARGEST ? LARGEST / most : 1;
  return {
    kind, height: d.height, values: d.config.showValues, legend: round && d.config.showLegend, ...(round && d.calm ? { soft: true as const } : {}),
    // Unendlich (Formel geteilt durch null) gibt es in JSON nicht; die Beschriftung sagt es weiter.
    marks: shown.map((p, i) => ({ id: p.key, label: p.label, value: finite(p.value) * scale, text: d.fmt(p.value), tone: tone(p, i) })),
    ...(kind === "donut" && d.config.showValues && d.points.length ? { total: d.fmt(chartTotal(d.points)) } : {}),
    ...(d.number === undefined ? {} : { number: { text: d.fmt(d.number), label: numberLabel(d) } }),
    ...(d.config.caption ? { caption: d.config.caption } : {}),
    ...(round && d.points.length && !chartTotal(d.points) ? { note: "No value is above zero, so there is nothing to draw." } : d.points.length > MARKS ? { note: `Showing ${shown.length} of ${d.points.length.toLocaleString("en-US")} values` } : {}),
  };
}
