// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was iOS nicht selbst zeichnen kann, kommt als Bild: Formeln, Diagramme, Verläufe als Cover und die Zeichen aus dem
// Icon-Satz. Gemalt wird es hier mit dem, was der Browser dafür ohnehin lädt (KaTeX, Mermaid, Phosphor, Tokens). Die Quelle
// `paint:…` nennt alles, wovon das Bild abhängt, auch hell oder dunkel: Dieselbe Quelle ist immer dasselbe Bild.
import { parsePhosphorIcon, type PageCoverValue } from "@based/core";
import { iconColorVar, loadPhosphor, mermaidErrorText, renderMermaid } from "@based/editor";
import { coverBackground } from "../components/PageCover.js";
import { loadTeX, renderTeX } from "../equation.js";

export const PAINT = "paint:";
/** Fertig (Größe in Punkten), missglückt mit einem Satz dazu, oder `undefined`: noch in Arbeit. */
export type Painted = { size: [width: number, height: number]; png: string } | { error: string };
/** Was man von einem Bild weiß, auch wenn es selbst schon wieder vergessen ist. */
export type Drawn = { size: [width: number, height: number] } | { error: string };

/** Mehr als das zeigt kein Telefon, und iOS verkleinert größere Bilder ohnehin (PagePictures). */
const MOST = 1600, SHARP = 3, KEPT = 60;

/** Hell oder dunkel und der Stil: Danach richten sich die Farben im Bild. */
export function look(): string {
  const { theme = "", style = "", typeface = "" } = document.documentElement.dataset;
  return [theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"), style, typeface].join(".");
}
export const mathSource = (tex: string) => `${PAINT}math:${look()}:${tex}`;
export const diagramSource = (code: string) => `${PAINT}mermaid:${look()}:${code}`;
export const coverSource = (cover: PageCoverValue) => { const css = coverBackground(cover); return css && `${PAINT}cover:${look()}:${css}`; };
export const iconSource = (icon: string) => (parsePhosphorIcon(icon) ? `${PAINT}icon:${look()}:${icon}` : undefined);

// Behalten werden nur die letzten Bilder, die Größe aber von jedem: Sonst fehlte auf einer Seite mit mehr als `KEPT` Formeln
// immer eine, sie würde neu gemalt, verdrängte die nächste, und die Seite zeichnete sich ohne Ende neu.
/** Ein Fehler kann vorübergehen (die Schrift oder ein Teil der App lud nicht): So lange gilt er, dann wird es noch einmal versucht. */
const AGAIN = 30_000;
const failed = new Map<string, number>(), tryAgain = (source: string) => Date.now() - (failed.get(source) ?? Infinity) >= AGAIN;
const done = new Map<string, Painted>(), known = new Map<string, Drawn>(), busy = new Map<string, Promise<Painted>>();

export function paint(source: string): Promise<Painted> {
  const held = done.get(source);
  if (held && !tryAgain(source)) return Promise.resolve(held);
  const running = busy.get(source);
  if (running) return running;
  const [, kind, asked, ...rest] = source.split(":"), what = rest.join(":");
  const draw = kind === "math" ? math(what) : kind === "mermaid" ? diagram(what) : kind === "cover" ? cover(what) : kind === "icon" ? icon(what) : Promise.reject(new Error("Unknown picture"));
  const made = draw.catch((e): Painted => ({ error: kind === "mermaid" ? mermaidErrorText(e) : e instanceof Error ? e.message : String(e) })).then((out) => {
    busy.delete(source);
    // Hell und dunkel wechselten, während gemalt wurde: Unter dieser Quelle stünden die Farben der anderen.
    if ("size" in out && look() !== asked) return { error: "The appearance changed." };
    if ("error" in out) failed.set(source, Date.now()); else failed.delete(source);
    if (done.size >= KEPT) done.delete(done.keys().next().value!);
    done.set(source, out);
    known.set(source, "size" in out ? { size: out.size } : out);
    return out;
  });
  busy.set(source, made);
  return made;
}
/** Was schon da ist; sonst beginnt die Arbeit, und `then` läuft, wenn sie fertig ist. */
export function painted(source: string, then: () => void): Drawn | undefined {
  const held = known.get(source);
  if (!held || tryAgain(source)) void paint(source).then(then);
  return held;
}

/** Das Bild hat genau die Größe, die dazu gesagt wird; sonst zöge iOS es auf ganze Punkte auseinander. */
function sheet(drawnWidth: number, drawnHeight: number, sharp = Math.min(SHARP, MOST / Math.max(drawnWidth, drawnHeight))) {
  const width = Math.ceil(drawnWidth), height = Math.ceil(drawnHeight);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * sharp));
  canvas.height = Math.max(1, Math.round(height * sharp));
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("No room to draw");
  pen.scale(sharp, sharp);
  return { pen, end: (): Painted => ({ size: [width, height], png: canvas.toDataURL("image/png").split(",")[1]! }) };
}

/** Eine Farbe der Tokens als Wert, den die Leinwand versteht. */
function inked(css: string): string {
  const probe = document.createElement("i");
  probe.style.color = css;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

async function svgImage(svg: string, width: number, height: number): Promise<Painted> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    await new Promise<void>((ok, fail) => { image.onload = () => ok(); image.onerror = () => fail(new Error("This picture could not be drawn.")); image.src = url; });
    const { pen, end } = sheet(width, height);
    pen.drawImage(image, 0, 0, width, height);
    return end();
  } finally { URL.revokeObjectURL(url); }
}

async function diagram(code: string): Promise<Painted> {
  const svg = new DOMParser().parseFromString(await renderMermaid(code), "image/svg+xml").documentElement;
  const [, , width = 0, height = 0] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (!(width > 0 && height > 0)) throw new Error("This diagram is empty.");
  // Ohne eigene Maße nimmt ein Bild 300 × 150 an; Mermaid schreibt nur „100 %“.
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.removeAttribute("style");
  return svgImage(new XMLSerializer().serializeToString(svg), width, height);
}

async function icon(name: string): Promise<Painted> {
  const ref = parsePhosphorIcon(name), entry = ref && (await loadPhosphor()).find((e) => e.name === ref.name);
  if (!ref || !entry) throw new Error("Unknown icon");
  return svgImage(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="64" height="64" fill="${inked(iconColorVar(ref.color))}">${entry.svg}</svg>`, 64, 64);
}

async function cover(css: string): Promise<Painted> {
  const colors = [...css.matchAll(/var\(--[\w-]+\)/g)].map(([c]) => inked(c)), width = 400, height = 200;
  const { pen, end } = sheet(width, height, 2);
  if (colors.length > 1) {
    // 135° wie in CSS: Die Linie ist so lang, dass die Ecken genau die beiden Farben haben.
    const half = (width + height) / 4, line = pen.createLinearGradient(width / 2 - half, height / 2 - half, width / 2 + half, height / 2 + half);
    line.addColorStop(0, colors[0]!);
    line.addColorStop(1, colors.at(-1)!);
    pen.fillStyle = line;
  } else pen.fillStyle = colors[0] ?? "transparent";
  pen.fillRect(0, 0, width, height);
  return end();
}

// MARK: Formeln

/**
 * KaTeX setzt die Formel aus Buchstaben, Strichen und kleinen Zeichnungen. Hier wird jedes davon an seine Stelle auf der
 * Leinwand gemalt. Das ganze Stück als `foreignObject` in ein Bild zu legen, sperrt WebKit für das Auslesen.
 */
async function math(tex: string): Promise<Painted> {
  await loadTeX();
  const set = renderTeX(tex, true);
  if ("error" in set) throw new Error(set.error);
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;left:0;top:0;width:max-content;visibility:hidden;pointer-events:none;font-size:17px;color:var(--ink)";
  host.innerHTML = set.html;
  document.body.append(host);
  try {
    const root = host.querySelector<HTMLElement>(".katex-html");
    if (!root) throw new Error("This formula could not be drawn.");
    // Lädt daneben noch ein anderes Stylesheet, meldet Safari das von KaTeX als geladen, bevor es gilt: Die Formel wurde ein
    // Strich von mehreren tausend Punkten (Astra C4-004). Gemalt wird erst, wenn die Regeln da sind.
    for (let tries = 0; getComputedStyle(root.querySelector(".base") ?? root).position !== "relative"; tries++) {
      if (tries === 100) throw new Error("This formula could not be drawn.");
      await new Promise((go) => setTimeout(go, 50));
    }
    const words: { node: Text; el: Element }[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (/[^\s\u200b]/.test(n.nodeValue ?? "") && n.parentElement && !n.parentElement.closest("svg")) words.push({ node: n as Text, el: n.parentElement });
    const font = (el: Element) => { const c = getComputedStyle(el); return `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; };
    // Die Schriften kommen erst, wenn sie jemand braucht; vorher stünden falsche Buchstaben an falschen Stellen. Lädt eine
    // nicht, ist das ein Fehler, der vorübergeht (`AGAIN`): Ein Bild mit Ersatzzeichen bliebe für immer.
    await Promise.all([...new Set(words.map((w) => font(w.el)))].map((f) => document.fonts.load(f).catch(() => { throw new Error("This formula could not be drawn."); })));
    await document.fonts.ready;
    const marks = [...root.querySelectorAll("*")];
    const box = root.getBoundingClientRect(), pad = 4;
    let [left, top, right, bottom] = [box.left, box.top, box.right, box.bottom];
    const spans = words.map((w) => { const range = document.createRange(); range.selectNodeContents(w.node); return { ...w, at: range.getBoundingClientRect() }; });
    for (const { at } of spans) { left = Math.min(left, at.left); right = Math.max(right, at.right); }
    // Hohe Brüche und Wurzeln ragen aus der Zeile; was die Zeichen an Luft mitbringen, zählt nicht.
    for (const el of marks) { if (el.closest("svg")) continue; const r = el.getBoundingClientRect(); if (r.height > 0 && el.classList.contains("strut")) { top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); } }
    left -= pad; top -= pad; right += pad; bottom += pad;
    const { pen, end } = sheet(right - left, bottom - top);
    pen.translate(-left, -top);
    for (const el of marks) {
      if (el instanceof SVGSVGElement) { svg(pen, el); continue; }
      if (el.closest("svg")) continue;
      const c = getComputedStyle(el), r = el.getBoundingClientRect();
      pen.fillStyle = c.backgroundColor;
      pen.fillRect(r.left, r.top, r.width, r.height);
      const side = (name: "Top" | "Right" | "Bottom" | "Left") => (c[`border${name}Style`] === "none" ? 0 : parseFloat(c[`border${name}Width`]) || 0);
      const [t, e, b, s] = [side("Top"), side("Right"), side("Bottom"), side("Left")];
      if (t) { pen.fillStyle = c.borderTopColor; pen.fillRect(r.left, r.top, r.width, t); }
      if (b) { pen.fillStyle = c.borderBottomColor; pen.fillRect(r.left, r.bottom - b, r.width, b); }
      if (s) { pen.fillStyle = c.borderLeftColor; pen.fillRect(r.left, r.top, s, r.height); }
      if (e) { pen.fillStyle = c.borderRightColor; pen.fillRect(r.right - e, r.top, e, r.height); }
    }
    pen.textBaseline = "alphabetic";
    for (const { node, el, at } of spans) {
      pen.font = font(el);
      pen.fillStyle = getComputedStyle(el).color;
      const text = (node.nodeValue ?? "").replaceAll("\u200b", ""), m = pen.measureText(text);
      pen.fillText(text, at.left, at.top + (at.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent);
    }
    return end();
  } finally { host.remove(); }
}

/** Wurzelzeichen, große Klammern und Pfeile. Lange Striche sind länger gezeichnet als gezeigt, deshalb der Ausschnitt. */
function svg(pen: CanvasRenderingContext2D, el: SVGSVGElement) {
  const at = el.getBoundingClientRect(), view = el.viewBox.baseVal;
  let [left, top, right, bottom] = [at.left, at.top, at.right, at.bottom];
  for (let up = el.parentElement; up && !up.classList.contains("katex-html"); up = up.parentElement) {
    if (getComputedStyle(up).overflow !== "hidden" && getComputedStyle(up).overflowX !== "hidden") continue;
    const r = up.getBoundingClientRect();
    left = Math.max(left, r.left); top = Math.max(top, r.top); right = Math.min(right, r.right); bottom = Math.min(bottom, r.bottom);
  }
  pen.save();
  pen.beginPath();
  pen.rect(left, top, right - left, bottom - top);
  pen.clip();
  pen.fillStyle = pen.strokeStyle = getComputedStyle(el).color;
  pen.translate(at.left, at.top);
  for (const line of el.querySelectorAll("line")) {
    const place = (name: string, full: number) => { const v = line.getAttribute(name) ?? "0"; return v.endsWith("%") ? parseFloat(v) / 100 * full : parseFloat(v); };
    pen.lineWidth = parseFloat(getComputedStyle(line).strokeWidth) || 1;
    pen.beginPath();
    pen.moveTo(place("x1", at.width), place("y1", at.height));
    pen.lineTo(place("x2", at.width), place("y2", at.height));
    pen.stroke();
  }
  if (view && view.width > 0 && view.height > 0) {
    const ratio = el.getAttribute("preserveAspectRatio") ?? "xMidYMid meet", fit = [at.width / view.width, at.height / view.height] as const;
    const by = ratio.endsWith("slice") ? Math.max(...fit) : Math.min(...fit), none = ratio.startsWith("none");
    const shift = (room: number, key: string) => (none || ratio.includes(key + "Min") ? 0 : ratio.includes(key + "Max") ? room : room / 2);
    pen.translate(shift(at.width - view.width * by, "x"), shift(at.height - view.height * by, "Y"));
    if (none) pen.scale(...fit); else pen.scale(by, by);
    pen.translate(-view.x, -view.y);
    for (const path of el.querySelectorAll("path")) pen.fill(new Path2D(path.getAttribute("d") ?? ""));
  }
  pen.restore();
}
