// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Graph für die iPhone-App: aus der Szene von screens/Graph.tsx wird das Netz, das die Hülle zeichnet
// (GraphField.swift). Rein, ohne DOM. Plätze, Größen und Reihenfolge entscheidet weiter das Web.
import type { PageGraph } from "@based/core";
import type { GraphNet } from "./nativeScreens.js";

export interface DrawnGraph {
  graph: PageGraph; counts: ReadonlyMap<string, number>; links: readonly (readonly [number, number])[]; radius: ArrayLike<number>;
  /** Knoten nach Grad absteigend: In dieser Reihenfolge bekommen sie ihren Namen. */ byDegree: readonly number[];
  layout: { readonly x: ArrayLike<number>; readonly y: ArrayLike<number> };
}
/** Ein Netz und wo darin ein Knoten steht. */
export interface SentNet { net: GraphNet; places: ReadonlyMap<string, number> }

const tenth = (n: number) => Math.round(n * 10) / 10 || 0;

export function netOf(s: DrawnGraph, rev: number): SentNet {
  const net: GraphNet = { rev, ids: [], titles: [], kinds: [], sizes: [], more: [], at: [], links: [], databases: [] };
  const place = new Int32Array(s.graph.nodes.length), places = new Map<string, number>();
  s.byDegree.forEach((i, rank) => {
    const node = s.graph.nodes[i]!;
    place[i] = rank;
    places.set(node.id, rank);
    net.ids.push(node.id);
    net.titles.push(node.title || "Untitled");
    net.kinds.push(node.kind === "row" ? 0 : node.top ? 2 : 1);
    if (node.kind === "database") net.databases!.push(rank);
    net.sizes.push(tenth(s.radius[i]!));
    net.more.push(s.counts.get(node.id) ?? 0);
    net.at.push(tenth(s.layout.x[i]!), tenth(s.layout.y[i]!));
  });
  for (const [a, b] of s.links) net.links.push(place[a]!, place[b]!);
  return { net, places };
}

/** Wo die Treffer einer Suche stehen. Ein Treffer in einer Gruppe zeigt auf den Knoten, der sie zusammenfasst. */
export function marksIn(sent: SentNet | undefined, ids: Iterable<string>, parent?: ReadonlyMap<string, string>): { rev: number; at: number[] } {
  const at = new Set<number>();
  if (sent) for (const id of ids) {
    const place = sent.places.get(id) ?? sent.places.get(parent?.get(id) ?? "");
    if (place !== undefined) at.add(place);
  }
  return { rev: sent?.net.rev ?? 0, at: [...at] };
}

/** Mit wem ein Knoten verbunden ist: jeder einmal, der am besten vernetzte zuerst. */
export function neighborsOf(graph: PageGraph, id: string): { ids: string[]; in: number; out: number } {
  const near = new Set<string>(), degree = new Map<string, number>();
  let into = 0, out = 0;
  for (const e of graph.edges) {
    degree.set(e.s, (degree.get(e.s) ?? 0) + 1);
    degree.set(e.t, (degree.get(e.t) ?? 0) + 1);
    if (e.t === id) { into++; near.add(e.s); }
    if (e.s === id) { out++; near.add(e.t); }
  }
  near.delete(id);
  return { ids: [...near].sort((a, b) => degree.get(b)! - degree.get(a)! || (a < b ? -1 : 1)), in: into, out };
}
