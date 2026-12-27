// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Pins eines Ausschnitts, nahe zu Clustern zusammengefasst, und was ein Tipp darauf bewirkt. Rein; genutzt von der Karte
// im Browser (layouts/Map.tsx) und in der iPhone-App (layouts/SystemViews.tsx).
import { cluster, fitBounds, project, toScreen, unproject, worldSize, TILE, type Cluster, type Pt, type Size, type Viewport } from "./geo.js";
import type { LocatedRow } from "./rows.js";

export const CLUSTER_RADIUS = 40;
export interface ProjectedRow { r: LocatedRow; p: Pt }
export const projectRows = (located: readonly LocatedRow[]): ProjectedRow[] => located.map((r) => ({ r, p: project(r.place) }));

/** Nur was im Bild liegt, wird gerechnet. */
export function clustersIn(rows: readonly ProjectedRow[], vp: Viewport, size: Size): Cluster<LocatedRow>[] {
  const m = CLUSTER_RADIUS;
  const pts = rows.flatMap(({ r, p }) => {
    const s = toScreen(p, vp, size);
    return s.x < -m || s.y < -m || s.x > size.width + m || s.y > size.height + m ? [] : [{ item: r, x: s.x, y: s.y }];
  });
  return cluster(pts, CLUSTER_RADIUS);
}

/** Ein Tipp zeigt die Zeilen, oder führt so weit hinein, dass sich ein Cluster teilt. */
export function openPins(items: readonly LocatedRow[], vp: Viewport, size: Size): { rows: string[] } | { vp: Viewport } {
  const same = items.every((x) => x.place.lat === items[0]!.place.lat && x.place.lon === items[0]!.place.lon);
  if (items.length === 1 || same || vp.zoom >= 16) return { rows: items.map((x) => x.row.id) };
  return { vp: fitBounds(items.map((x) => x.place), size, { padding: 80, maxZoom: 16 }) };
}

/** Wo ein Cluster steht. Die Längen zählen vom ersten Ort aus: Neben der Datumsgrenze läge die Mitte von 179° und −179° sonst bei 0°. */
export function centerOf(items: readonly LocatedRow[]): { lat: number; lon: number } {
  const first = items[0]!.place.lon, mean = (of: (p: LocatedRow["place"]) => number) => items.reduce((s, x) => s + of(x.place), 0) / items.length;
  const lon = first + mean((p) => p.lon - first - 360 * Math.round((p.lon - first) / 360));
  return { lat: mean((p) => p.lat), lon: lon - 360 * Math.round(lon / 360) };
}

/** Ausschnitt, wie ihn die Karte von iOS kennt: Mitte und Weite in Grad. */
export interface Region { lat: number; lon: number; latSpan: number; lonSpan: number }

export function regionOf(vp: Viewport, size: Size): Region {
  const w = worldSize(vp.zoom), half = size.height / 2 / w, mid = unproject({ x: vp.cx, y: vp.cy });
  const top = unproject({ x: 0, y: Math.max(0, vp.cy - half) }).lat, bottom = unproject({ x: 0, y: Math.min(1, vp.cy + half) }).lat;
  return { ...mid, latSpan: Math.min(170, top - bottom), lonSpan: Math.min(360, (size.width / w) * 360) };
}

export function viewportOf(r: Region, size: Size): Viewport | undefined {
  if (![r.lat, r.lon, r.lonSpan, size.width, size.height].every(Number.isFinite) || r.lonSpan <= 0 || size.width <= 0 || size.height <= 0) return undefined;
  const { x, y } = project(r);
  return { cx: ((x % 1) + 1) % 1, cy: y, zoom: Math.log2((size.width * 360) / Math.min(360, r.lonSpan) / TILE) };
}
