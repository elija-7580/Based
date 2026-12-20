// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { PageGraph } from "@based/core";

export interface Overview {
  parent: Map<string, string>;
  counts: Map<string, number>;
  isolated: Set<string>;
}

/**
 * A row with a relation, a page with a mention and every branching node must
 * keep its own position. Only fold siblings with exactly one parent edge.
 * Keep the original PageGraph intact for search, totals and page details.
 */
export function overviewOf(graph: PageGraph): Overview | undefined {
  if (graph.nodes.length < 500) return;
  const degrees = new Map<string, number>();
  for (const { s, t } of graph.edges) {
    degrees.set(s, (degrees.get(s) ?? 0) + 1);
    degrees.set(t, (degrees.get(t) ?? 0) + 1);
  }
  const groups = new Map<string, string[]>();
  for (const { s, t, k } of graph.edges) {
    if (k !== "child" || degrees.get(t) !== 1) continue;
    const group = groups.get(s);
    if (group) group.push(t);
    else groups.set(s, [t]);
  }
  const parent = new Map<string, string>(), counts = new Map<string, number>();
  for (const [id, children] of groups) {
    if (children.length < 12) continue;
    counts.set(id, children.length);
    for (const child of children) parent.set(child, id);
  }
  if (!counts.size) return;
  const isolated = new Set(graph.nodes.filter(node => !degrees.has(node.id)).map(node => node.id));
  if (isolated.size < 100) isolated.clear();
  return { parent, counts, isolated };
}

export function projectOverview(graph: PageGraph, plan: Overview, reveal?: string) {
  const visible = (id: string) => id === reveal || (!plan.parent.has(id) && !plan.isolated.has(id));
  const counts = new Map(plan.counts);
  const owner = reveal && plan.parent.get(reveal);
  if (owner) counts.set(owner, counts.get(owner)! - 1);
  return {
    graph: { nodes: graph.nodes.filter(node => visible(node.id)), edges: graph.edges.filter(e => visible(e.s) && visible(e.t)) },
    counts,
    isolated: plan.isolated.size - (reveal && plan.isolated.has(reveal) ? 1 : 0),
  };
}

/** A hard minimum zoom cropped large imported workspaces. Cap only the upper end. */
export function fitGraph(bounds: { minX: number; maxX: number; minY: number; maxY: number }, width: number, height: number) {
  const { minX, maxX, minY, maxY } = bounds;
  const inset = Math.min(48, Math.min(width, height) / 4);
  const k = Math.min(2.2, Math.max(1, width - inset * 2) / Math.max(1, maxX - minX),
    Math.max(1, height - inset * 2) / Math.max(1, maxY - minY));
  return { k, x: width / 2 - (minX + maxX) / 2 * k, y: height / 2 - (minY + maxY) / 2 * k };
}

export interface Box { x: number; y: number; w: number; h: number }

/** Highest priority first. Try below and above a node, then defer the label until zoomed in. */
export function placeLabel(used: Box[], width: number, height: number, x: number, y: number, offset: number, w: number, h: number, nodes: Box[] = []) {
  if (w > width || h > height) return;
  const left = Math.max(0, Math.min(width - w, x - w / 2));
  const candidates = [[left, y + offset], [left, y - offset - h],
    [x + offset, y - h / 2], [x - offset - w, y - h / 2]] as const;
  for (const [start, top] of candidates) {
    if (start < 0 || start + w > width || top < 0 || top + h > height) continue;
    const touches = (b: Box) => start < b.x + b.w && start + w > b.x && top < b.y + b.h && top + h > b.y;
    if (used.some(touches) || nodes.some(touches)) continue;
    const box = { x: start, y: top, w, h };
    used.push(box);
    return box;
  }
}
