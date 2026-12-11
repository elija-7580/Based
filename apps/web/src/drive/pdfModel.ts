// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive, PDF-Anzeige: die Rechnung ohne DOM – Zoomstufen, „Fit width“, welche Seite gerade „die aktuelle“ ist und
// welche Seiten ein Bild behalten dürfen. PdfView.tsx zeichnet nur, was hier herauskommt.

/** Feste Zoomstufen der Knöpfe; „Fit width“ darf dazwischen liegen. */
export const ZOOM_STEPS: readonly number[] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
export const ZOOM_MIN = ZOOM_STEPS[0]!;
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1]!;
/** „Fit width“ vergrößert kleine Seiten höchstens so weit. */
export const FIT_MAX = 1.5;
/** Größte Kante einer gerechneten Seite in Geräte-Pixeln. */
export const CANVAS_EDGE_MAX = 4096;

const EPS = 0.001;

export const clampZoom = (z: number): number => (Number.isFinite(z) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) : 1);

/** Nächste feste Stufe über dem Wert (auch von einem „Fit width“-Wert dazwischen aus). */
export function zoomIn(z: number): number {
  return ZOOM_STEPS.find((s) => s > z + EPS) ?? ZOOM_MAX;
}

export function zoomOut(z: number): number {
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) if (ZOOM_STEPS[i]! < z - EPS) return ZOOM_STEPS[i]!;
  return ZOOM_MIN;
}

/** „120%“ */
export const zoomLabel = (z: number): string => `${Math.round(z * 100)}%`;

/**
 * Maßstab, bei dem die breiteste Seite (in Punkt) in `available` px passt – höchstens FIT_MAX, nie unter der
 * kleinsten Stufe. Ohne Maße (noch nicht geladen, Breite 0): 1.
 */
export function fitWidthScale(available: number, widestPage: number): number {
  if (!(available > 0) || !(widestPage > 0)) return 1;
  return Math.max(ZOOM_MIN, Math.min(FIT_MAX, available / widestPage));
}

export interface PageBox {
  /** Oberkante relativ zum Anfang des gerollten Inhalts. */
  top: number;
  height: number;
}

/** Seiten untereinander: Oberkanten aus den Höhen, mit Abstand davor, dazwischen und danach. */
export function stackPages(heights: readonly number[], gap: number): PageBox[] {
  const out: PageBox[] = [];
  let y = gap;
  for (const h of heights) {
    out.push({ top: y, height: h });
    y += h + gap;
  }
  return out;
}

/**
 * Die aktuelle Seite (ab 1): die, die die Mitte des sichtbaren Bereichs trifft – liegt die Mitte in einem
 * Zwischenraum, die nächste darunter; ganz am Ende die letzte. Ohne Seiten: 0.
 */
export function currentPage(pages: readonly PageBox[], scrollTop: number, viewHeight: number): number {
  if (pages.length === 0) return 0;
  const mid = scrollTop + viewHeight / 2;
  for (let i = 0; i < pages.length; i++) {
    if (mid < pages[i]!.top + pages[i]!.height) return i + 1;
  }
  return pages.length;
}

/**
 * Seiten (ab 1), die ein Bild haben sollen: alles, was den sichtbaren Bereich plus `margin` darüber und darunter
 * berührt. `[first, last]`, oder `undefined` ohne Seiten.
 */
export function renderWindow(pages: readonly PageBox[], scrollTop: number, viewHeight: number, margin: number): [number, number] | undefined {
  if (pages.length === 0) return undefined;
  const from = scrollTop - margin, to = scrollTop + viewHeight + margin;
  let first = 0, last = 0;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]!;
    if (p.top + p.height < from) continue;
    if (p.top > to) break;
    if (!first) first = i + 1;
    last = i + 1;
  }
  if (!first) {
    // Bereich liegt ganz in einem Zwischenraum oder hinter dem Ende: die aktuelle Seite allein.
    const cur = currentPage(pages, scrollTop, viewHeight);
    return [cur, cur];
  }
  return [first, last];
}

/** Reihenfolge zum Rechnen: die aktuelle Seite zuerst, dann abwechselnd die Nachbarn. */
export function renderOrder(window: [number, number], current: number): number[] {
  const [first, last] = window;
  const c = Math.min(last, Math.max(first, current));
  const out = [c];
  for (let d = 1; c - d >= first || c + d <= last; d++) {
    if (c + d <= last) out.push(c + d);
    if (c - d >= first) out.push(c - d);
  }
  return out;
}

/**
 * Auflösung des Bilds: Geräte-Pixel je CSS-Pixel, so begrenzt, dass keine Kante über CANVAS_EDGE_MAX geht
 * (große Pläne bei 400 % würden sonst hunderte MB brauchen).
 */
export function outputScale(cssWidth: number, cssHeight: number, devicePixelRatio: number, edgeMax = CANVAS_EDGE_MAX): number {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
  const edge = Math.max(cssWidth, cssHeight);
  if (!(edge > 0)) return dpr;
  return Math.min(dpr, edgeMax / edge);
}

/** Rollposition, die nach einem Zoomwechsel dieselbe Stelle (Anteil der Seite an der Oberkante der Ansicht) zeigt. */
export function keepPosition(before: readonly PageBox[], after: readonly PageBox[], scrollTop: number): number {
  if (before.length === 0 || after.length !== before.length) return 0;
  let i = 0;
  while (i < before.length - 1 && before[i + 1]!.top <= scrollTop) i++;
  const b = before[i]!, a = after[i]!;
  const part = b.height > 0 ? (scrollTop - b.top) / b.height : 0;
  return Math.max(0, a.top + part * a.height);
}
