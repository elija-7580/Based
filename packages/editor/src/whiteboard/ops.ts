// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Objekt des Boards als Liste von Zeichenschritten, für eine Hülle, die selbst zeichnet (iPhone-App, BoardPaint.swift).
// Es gibt keine zweite Fassung der Zeichenregeln: render.ts zeichnet auf einen Mitschreiber statt auf eine Leinwand. Farben
// stehen als Namen darin (`boardInks` sagt, was sie gerade sind), Maße in Welt-px ab der linken oberen Ecke des Objekts.
// Mitgeschrieben wird wie ganz nah heran: haarfeine Linien haben fast keine Breite, die Hülle macht daraus einen Bildpunkt.
import { connectorPoints, inkPointsOf, isConnector, type InkPoint, type WBConnector, type WBObject, type WBShape } from "@based/core";
import { cachedOutline, drawConnector, drawShape, farFill, type BoardResources, type BoardTheme } from "./render.js";
import { setBoardFonts } from "./markdown.js";

/** Weg: 0 hin (x y), 1 Linie (x y), 2 Bogen (cx cy x y), 3 Kurve (4 + x y), 4 runde Ecke (x1 y1 x2 y2 r), 5 zu, 6 Oval (mx my rx ry), 7 Rechteck (x y w h). */
export type BoardPath = number[];
export type BoardOp =
  /** Fläche; `part`: wie deckend. */
  | ["fill", ink: string, path: BoardPath, part: number]
  /** Breite 0 und ab 1,5 (Ränder, Verbindungen): mindestens ein Bildpunkt. Dazwischen liegen Striche im Text, die mit ihm dünner werden. */
  | ["line", ink: string, width: number, path: BoardPath, dash: number[]]
  /** `y` ist die Mitte der Zeile. `kind`: „i“ schräg, „m“ feste Breite, „c“ mittig, „r“ rechtsbündig. */
  | ["text", ink: string, text: string, x: number, y: number, size: number, weight: number, kind: string]
  /** Umriss eines Stifts (glatt durch die Mitten seiner Punkte) und Textmarker (Linie, scheint durch): Punkte × `unit`, je zwei Int16 in base64. */
  | ["pen", ink: string, width: number, unit: number, points: string]
  | ["mark", ink: string, width: number, unit: number, points: string]
  /** Bild einer Quelle; solange es fehlt, gilt `instead`. */
  | ["image", source: string, x: number, y: number, w: number, h: number, instead: BoardOp[]]
  | ["clip", path: BoardPath] | ["save"] | ["restore"];

/** Weit weg wird ein Objekt ein Rechteck: unter `least` Bildschirm-px, `flat`: auch, wenn die Fläche unter 20 % steht. */
export interface BoardFar { ink: string; least: number; flat?: true }

/** Bilder und PDF-Seiten als Quelle, nicht als Bild. */
export const PDF_SOURCE = "board-pdf:";
export type BoardWords = Pick<BoardResources, "text" | "title">;

/** SF, wie die Hülle es zeichnet: Umbrüche werden mit ihrer Schrift gemessen, nicht mit der im Browser gewählten. */
const FONTS = { F: "-apple-system, system-ui, sans-serif", M: "ui-monospace, SFMono-Regular, Menlo, monospace" };
const FAR = 1000;
/** Treffer auf Aufgaben und die Höhe von Texten rechnen dann mit derselben Schrift. */
export const shellFonts = () => setBoardFonts(FONTS.F, FONTS.M);

const names = (map: Record<string, string>, group: string) => Object.fromEntries(Object.keys(map).map((k) => [k, `${group}.${k}`]));
/** Dasselbe Thema, in dem jede Farbe ihren Namen trägt. */
export function namedTheme(t: BoardTheme): BoardTheme {
  return {
    bg: "bg", dot: "dot", ink: "ink", muted: "muted", card: "card", raised: "raised", line: "line", border: "border", select: "select", selectFill: "selectFill", peer: "peer",
    font: "F", mono: "M", marker: "marker", noteInk: "noteInk", dark: t.dark,
    notes: names(t.notes, "fill"), fills: names(t.fills, "fill"), pens: names(t.pens, "pen"), highlights: names(t.highlights, "mark"),
  };
}
/** Was die Namen gerade sind, als CSS-Farbe. */
export function boardInks(t: BoardTheme): Record<string, string> {
  const inks: Record<string, string> = { white: "white", gray: "gray" };
  for (const k of ["bg", "dot", "ink", "muted", "card", "raised", "line", "border", "select", "selectFill", "peer", "marker"] as const) inks[k] = t[k];
  for (const [group, map] of [["fill", t.fills], ["pen", t.pens], ["mark", t.highlights]] as const) for (const [k, v] of Object.entries(map)) inks[`${group}.${k}`] = v;
  return inks;
}

let measurer: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
function measured(font: string, text: string): number {
  const key = `${font}|${text}`, held = widths.get(key);
  if (held !== undefined) return held;
  measurer ??= typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  let width = text.length * (Number(/([\d.]+)px/.exec(font)?.[1]) || 14) * 0.55;
  if (measurer) { measurer.font = font.replace(/px ([FM])$/, (_, f: "F" | "M") => `px ${FONTS[f]}`); width = measurer.measureText(text).width; }
  if (widths.size > 20_000) widths.clear();
  widths.set(key, width);
  return width;
}

const near = (n: number) => Math.round(n * 100) / 100;

/** Nimmt auf, was render.ts auf eine Leinwand zeichnen würde. Kann nur, was drawShape und drawConnector brauchen. */
class Recorder {
  readonly ops: BoardOp[] = [];
  fillStyle = ""; strokeStyle = ""; lineWidth = 1; font = ""; textAlign = "left"; textBaseline = "middle"; globalAlpha = 1; lineCap = "butt"; lineJoin = "miter"; globalCompositeOperation = "source-over";
  private path: BoardPath = [];
  private dash: number[] = [];
  private held: { fillStyle: string; strokeStyle: string; lineWidth: number; font: string; textAlign: string; globalAlpha: number }[] = [];
  constructor(private readonly ox: number, private readonly oy: number) {}

  private add(kind: number, ...points: number[]) { this.path.push(kind, ...points.map((v, i) => near(v - (i % 2 ? this.oy : this.ox)))); }
  beginPath() { this.path = []; }
  moveTo(x: number, y: number) { this.add(0, x, y); }
  lineTo(x: number, y: number) { this.add(1, x, y); }
  quadraticCurveTo(a: number, b: number, x: number, y: number) { this.add(2, a, b, x, y); }
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) { this.add(3, a, b, c, d, x, y); }
  arcTo(a: number, b: number, x: number, y: number, r: number) { this.add(4, a, b, x, y); this.path.push(near(r)); }
  closePath() { this.path.push(5); }
  ellipse(x: number, y: number, rx: number, ry: number) { this.add(6, x, y); this.path.push(near(rx), near(ry)); }
  arc(x: number, y: number, r: number) { this.ellipse(x, y, r, r); }
  rect(x: number, y: number, w: number, h: number) { this.add(7, x, y); this.path.push(near(w), near(h)); }
  fill() { this.ops.push(["fill", this.fillStyle, [...this.path], this.globalAlpha]); }
  stroke() { this.ops.push(["line", this.strokeStyle, this.lineWidth <= 1 / FAR ? 0 : near(this.lineWidth), [...this.path], this.dash]); }
  clip() { this.ops.push(["clip", [...this.path]]); }
  fillRect(x: number, y: number, w: number, h: number) { this.beginPath(); this.rect(x, y, w, h); this.fill(); }
  strokeRect(x: number, y: number, w: number, h: number) { this.beginPath(); this.rect(x, y, w, h); this.stroke(); }
  setLineDash(dash: number[]) { this.dash = [...dash]; }
  save() { const { fillStyle, strokeStyle, lineWidth, font, textAlign, globalAlpha } = this; this.held.push({ fillStyle, strokeStyle, lineWidth, font, textAlign, globalAlpha }); this.ops.push(["save"]); }
  restore() { Object.assign(this, this.held.pop()); this.ops.push(["restore"]); }
  measureText(text: string) { return { width: measured(this.font, text) }; }
  fillText(text: string, x: number, y: number) {
    const [, italic, weight, size, family] = /^(italic )?(\d+) ([\d.]+)px (.*)$/.exec(this.font) ?? [];
    if (!text || !size) return;
    const kind = (italic ? "i" : "") + (family === "M" || family?.includes("mono") ? "m" : "") + (this.textAlign === "center" ? "c" : this.textAlign === "right" ? "r" : "");
    this.ops.push(["text", this.fillStyle, text, near(x - this.ox), near(y - this.oy), near(Number(size)), Number(weight), kind]);
  }
  drawImage(image: { source: string }, x: number, y: number, w: number, h: number) { this.ops.push(["image", image.source, near(x - this.ox), near(y - this.oy), near(w), near(h), []]); }
}
const asCanvas = (r: Recorder) => r as unknown as CanvasRenderingContext2D;
const asImage = (source: string) => ({ source }) as unknown as CanvasImageSource;

/** Punkte als Int16 in base64: Ein Strich hat Hunderte davon, als Zahlen in JSON wäre er fünfmal so groß. */
export function packPoints(flat: readonly number[]): { unit: number; points: string } {
  let most = 0;
  for (const v of flat) most = Math.max(most, Math.abs(v));
  const unit = Math.max(0.05, most / 32_000), bytes = new Uint8Array(flat.length * 2), view = new DataView(bytes.buffer);
  flat.forEach((v, i) => view.setInt16(i * 2, Math.round(v / unit), true));
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { unit, points: btoa(text) };
}

/** Punkte eines Strichs, gestreckt auf die Größe, die er heute hat. */
function inkOps(o: WBShape, theme: BoardTheme): BoardOp[] {
  const pts: readonly InkPoint[] = o.ink ? inkPointsOf(o.ink) : [];
  if (!o.ink || pts.length === 0) return [];
  const width = Number(o.style?.width ?? 2.6), sx = o.w / (Number(o.style?.bw) || o.w || 1), sy = o.h / (Number(o.style?.bh) || o.h || 1);
  const across = near(width * Math.sqrt(Math.abs(sx * sy)));
  if (o.style?.tool === "hl") {
    const p = packPoints(pts.flatMap((q) => [q.x * sx, q.y * sy]));
    return [["mark", theme.highlights[String(o.style?.color)] ?? theme.highlights.sky ?? theme.muted, across, p.unit, p.points]];
  }
  const p = packPoints(cachedOutline(o.ink, width, o.style?.sim === true).map((v, i) => v * (i % 2 ? sy : sx)));
  return [["pen", theme.pens[String(o.style?.color)] ?? theme.ink, across, p.unit, p.points]];
}

/** Die Schritte eines Objekts, dessen linke obere Ecke bei 0, 0 liegt. Eine Drehung macht die Hülle. `editing`: ohne Text. */
export function shapeOps(o: WBShape, theme: BoardTheme, words: BoardWords, editing = false): BoardOp[] {
  if (o.kind === "ink") return inkOps(o, theme);
  const at: WBShape = { ...o, x: 0, y: 0, rot: 0 };
  const draw = (pictures: boolean) => {
    const pen = new Recorder(0, 0);
    drawShape(asCanvas(pen), theme, at, FAR, editing, {
      image: (ref) => (pictures ? asImage(ref) : undefined), ...(words.text ? { text: words.text } : {}), ...(words.title ? { title: words.title } : {}),
      pdf: (ref, page) => (pictures ? asImage(`${PDF_SOURCE}${page}:${ref}`) : undefined),
    });
    return pen.ops;
  };
  const ops = draw(true);
  if (!ops.some((op) => op[0] === "image")) return ops;
  // Was ohne das Bild dort stünde: der Platzhalter von render.ts.
  const same = new Set(ops.map((op) => JSON.stringify(op))), instead = draw(false).filter((op) => !same.has(JSON.stringify(op)));
  return ops.map((op) => (op[0] === "image" ? [...op.slice(0, 6), instead] as BoardOp : op));
}

/** Eine Verbindung liegt zwischen ihren Enden; `undefined`: eines davon fehlt, dann zeichnet auch das Web nichts. */
export function connectorOps(c: WBConnector, byID: ReadonlyMap<string, WBObject>, theme: BoardTheme, editing = false): { at: [number, number]; size: [number, number]; ops: BoardOp[] } | undefined {
  const p = connectorPoints(c, byID);
  if (!p) return undefined;
  const x = Math.min(p.from.x, p.to.x), y = Math.min(p.from.y, p.to.y), pen = new Recorder(x, y);
  drawConnector(asCanvas(pen), theme, c, byID, FAR, editing);
  return { at: [x, y], size: [Math.abs(p.from.x - p.to.x), Math.abs(p.from.y - p.to.y)], ops: pen.ops };
}

export function farOf(o: WBObject, theme: BoardTheme): BoardFar | undefined {
  if (isConnector(o)) return undefined;
  // Dieselben Grenzen wie in drawShape.
  const media = o.kind === "image" || (o.kind === "file" && o.style?.view === "pdf");
  const flat = !media && !o.rot && o.kind !== "ink" && o.kind !== "text" && !(o.kind === "shape" && o.style?.shape && o.style.shape !== "rect");
  return { ink: farFill(theme, o), least: media ? 3 : 8, ...(flat ? { flat: true as const } : {}) };
}
