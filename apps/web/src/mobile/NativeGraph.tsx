// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Graph in der iPhone-App (GraphScreen.swift, GraphField.swift). Was zu sehen ist, wie es liegt und was ein Tipp bewirkt,
// entscheidet weiter screens/Graph.tsx. Das Netz geht einmal mit fertigen Plätzen hinüber, danach nur noch, was gewählt ist.
import { GRAPH_EDGE_KINDS, type GraphEdgeKind, type GraphNode, type PageGraph } from "@based/core";
import { useEffect, useMemo } from "react";
import { fromSwift, relative } from "../shell/format.js";
import { marksIn, neighborsOf, type SentNet } from "./graphNet.js";
import { libraryAreas } from "./NativeLibrary.js";
import { nativeRows, pageLead, sendPart, useNativePart, type NativeAction, type NativeChoice } from "./nativeScreens.js";

/** So viele Treffer stehen in der Liste; markiert sind alle. */
const HITS = 40;
/** So viele Verbindungen lassen sich auf der Karte antippen. */
const LINKS = 16;
const KIND: Record<GraphNode["kind"], string> = { page: "Page", database: "Database", row: "Row" };
const EDGE: Record<GraphEdgeKind, string> = { child: "Sub-pages", mention: "Mentions and links", relation: "Relations" };
const number = (n: number) => n.toLocaleString("en-US");
const count = (n: number, one: string) => `${number(n)} ${one}${n === 1 ? "" : "s"}`;

export interface NativeGraphProps {
  graph: PageGraph | undefined; nodes: ReadonlyMap<string, GraphNode>; total: number; failed: string | undefined;
  sent: SentNet | undefined; /** So viele Knoten bekommen gerade ihren Platz. */ arranging: number | undefined; /** In diesem Knoten steckt der gesuchte. */ parent: ReadonlyMap<string, string> | undefined;
  detail: { full: boolean; grouped: number; hidden: number } | undefined; counts: ReadonlyMap<string, number> | undefined;
  sections: readonly { id: string; name: string }[]; section: string; sectionName: (id: string) => string; all: string;
  kinds: readonly GraphEdgeKind[]; connectedOnly: boolean; focus: string | undefined; depth: number;
  query: string; matches: readonly GraphNode[]; selected: string | undefined; visit: number; fit: number; goal: { id: string; rev: number } | undefined;
  favorites: readonly string[]; readOnly: boolean;
  onArea?: ((to: "library" | "customers" | "drive" | "graph" | "meetings" | "templates" | "apps") => void) | undefined;
  onSelect: (id: string | undefined) => void; /** Wählt und rückt in die Mitte. */ onShow: (id: string) => void; onOpen: (id: string) => void; onAround: (id: string | undefined) => void;
  onQuery: (text: string) => void; onFull: (full: boolean) => void; onSection: (id: string) => void; /** Schaltet um, was dann gilt: Zwei Tipps können vor dem nächsten Bild kommen. */ onConnected: () => void; onKind: (kind: GraphEdgeKind) => void;
  onDepth: (depth: number) => void; onArrange: () => void; onClear: () => void; onRetry: () => void;
  onFavorite: (id: string, on: boolean) => void; onDuplicate: (id: string) => void; onTrash: (id: string) => void;
}

export function NativeGraph(p: NativeGraphProps) {
  const { graph, sent, selected } = p, rows = nativeRows(), now = new Date();
  // Vor dem Teil `graph`: Was dort markiert ist, meint schon dieses Netz.
  useEffect(() => { if (sent) sendPart("net", sent.net); }, [sent]);

  const actionsOf = (node: GraphNode): (NativeAction & { run: () => unknown })[] => {
    const favorite = p.favorites.includes(node.id), around = p.focus === node.id;
    return [
      { id: "open", label: "Open", symbol: "doc.text", run: () => p.onOpen(node.id) },
      ...(!around && graph && !graph.edges.some((e) => (e.s === node.id) !== (e.t === node.id)) ? [] : [{ id: "around", label: around ? "Show whole graph" : "Show neighbourhood", symbol: "point.3.connected.trianglepath.dotted", run: () => p.onAround(around ? undefined : node.id) }]),
      ...(p.readOnly ? [] : [
        { id: "favorite", label: favorite ? "Remove from Favorites" : "Add to Favorites", symbol: favorite ? "star.slash" : "star", run: () => p.onFavorite(node.id, !favorite) },
        { id: "duplicate", label: "Duplicate", symbol: "plus.square.on.square", run: () => p.onDuplicate(node.id) },
        { id: "trash", label: "Move to Trash", symbol: "trash", danger: true as const, run: () => p.onTrash(node.id) },
      ]),
    ];
  };
  const lineOf = (node: GraphNode, detail: string) => rows.row({ id: node.id, title: node.title || "Untitled", ...(detail ? { detail } : {}), lead: pageLead(node.icon, node.kind === "database", node.id) }, () => p.onShow(node.id), actionsOf(node));

  const words = p.query.trim();
  const marks = useMemo(() => marksIn(sent, p.matches.map((n) => n.id), p.parent), [sent, p.matches, p.parent]);
  const shown = selected === undefined ? undefined : p.nodes.get(selected);
  const near = useMemo(() => graph && selected !== undefined ? neighborsOf(graph, selected) : undefined, [graph, selected]);
  const inside = shown && p.counts?.get(shown.id), around = p.focus === undefined ? undefined : p.nodes.get(p.focus);

  const pages = graph?.nodes.length ?? 0, areas = p.onArea ? libraryAreas() : [];
  const filtered = p.section !== p.all || p.connectedOnly || p.kinds.length < GRAPH_EDGE_KINDS.length || p.focus !== undefined;
  const empty = p.failed ? { title: "Couldn't build the graph", text: p.failed, symbol: "exclamationmark.triangle", button: "Try again" }
    : !graph || pages ? undefined
    : p.total && filtered ? { title: "Nothing matches", text: !p.kinds.length && p.connectedOnly ? "All link types are off." : "No pages fit these filters.", symbol: "magnifyingglass", button: "Show all pages" }
    : { title: "No pages yet", text: "Pages and the links between them show up here." };
  const pageCount = `${count(pages, "page")}${pages < p.total ? ` of ${number(p.total)}` : ""}`;

  useNativePart("graph", {
    visit: p.visit, title: "Graph", ...(graph && pages ? { detail: `${pageCount} · ${count(graph.edges.length, "link")}`, brief: count(pages, "page") } : {}),
    ...(areas.length > 1 ? { tabs: areas, tab: "graph" } : {}),
    views: p.detail ? [{ id: "overview", label: "Overview", on: !p.detail.full }, { id: "all", label: "All pages", on: p.detail.full }] : [],
    tools: [
      ...(p.sections.length ? [{ id: "section", label: "Teamspace", symbol: "folder", on: p.section !== p.all, choices: [{ id: p.all, label: "All pages" }, ...p.sections.map((s) => ({ id: s.id, label: s.name }))].map((c) => ({ ...c, on: c.id === p.section })) }] : []),
      { id: "links", label: "Links", symbol: "link", many: true, on: p.kinds.length < GRAPH_EDGE_KINDS.length, choices: GRAPH_EDGE_KINDS.map((k) => ({ id: k, label: EDGE[k], on: p.kinds.includes(k) })) },
      { id: "connected", label: "Only connected pages", symbol: "point.3.connected.trianglepath.dotted", on: p.connectedOnly },
      ...(p.focus === undefined ? [] : [{ id: "depth", label: "Neighbourhood", symbol: "arrow.left.and.right", choices: [1, 2, 3].map((n) => ({ id: String(n), label: count(n, "step"), on: n === p.depth })) }]),
      { id: "arrange", label: "Arrange again", symbol: "arrow.clockwise" },
    ] satisfies NativeChoice[],
    ...(p.arranging ? { waits: `Arranging ${count(p.arranging, "page")}…` } : {}),
    ...(p.detail && !p.detail.full && !words ? { hint: `${count(p.detail.grouped, "sub-page")} grouped${p.detail.hidden ? `, ${count(p.detail.hidden, "unlinked page")} hidden` : ""}. Search finds all.` } : {}),
    ...(around ? { around: { id: around.id, text: `Around “${around.title || "Untitled"}”`, button: "Show whole graph" } } : {}),
    ...(shown && near ? { selected: {
      id: shown.id, title: shown.title || "Untitled", lead: pageLead(shown.icon, shown.kind === "database", shown.id),
      detail: [KIND[shown.kind], p.sectionName(shown.section), "edited " + relative(fromSwift(shown.edited), now)].join(" · "),
      facts: [near.in + near.out ? `${number(near.in)} in, ${number(near.out)} out` : "No links", inside ? count(inside, "sub-page") + " grouped" : ""].filter(Boolean).join(" · "),
      links: near.ids.slice(0, LINKS).flatMap((id) => { const node = p.nodes.get(id); return node ? [lineOf(node, "")] : []; }), ...(near.ids.length > LINKS ? { more: `${number(near.ids.length - LINKS)} more` } : {}),
      buttons: [{ id: "open", label: "Open", primary: true }, p.focus === shown.id ? { id: "around", label: "Whole graph" } : { id: "around", label: "Neighbourhood", ...(near.ids.length ? {} : { disabled: true as const }) }],
    } } : {}),
    ...(words ? { search: { words, text: p.matches.length ? count(p.matches.length, "match").replace("matchs", "matches") : "No page with that title in this view.", rows: p.matches.slice(0, HITS).map((n) => lineOf(n, KIND[n.kind])), marks } } : {}),
    fit: p.fit, ...(p.goal ? { focus: p.goal } : {}), ...(empty ? { empty } : {}),
  }, {
    // Der erste Tipp wählt, der zweite öffnet; auf freier Fläche (leere Kennung) hebt er auf.
    tap: (id: string) => { if (id && id === selected) p.onOpen(id); else p.onSelect(id || undefined); },
    // Das X einer Karte schließt sie, nicht die, die inzwischen gewählt ist.
    close: (id: string) => { if (id === selected) p.onSelect(undefined); },
    show: rows.on.tap,
    menu: (id: string) => { const node = p.nodes.get(id); return node ? actionsOf(node).map(({ run: _, ...a }) => a) : []; },
    action: (id: string, name: string) => { const node = p.nodes.get(id); if (node) actionsOf(node).find((a) => a.id === name)?.run(); },
    // Das Netz kam bei der Hülle nicht an.
    net: () => { if (sent) sendPart("net", sent.net); },
    whole: () => p.onAround(undefined), search: p.onQuery,
    next: () => { const at = p.matches.findIndex((n) => n.id === selected), next = p.matches[(at + 1) % Math.max(1, p.matches.length)]; if (next) p.onShow(next.id); },
    tab: (id: string) => { if (id !== "graph") p.onArea?.(id as "library"); }, view: (id: string) => p.onFull(id === "all"), clear: () => (p.failed ? p.onRetry : p.onClear)(),
    tool: (id: string, value?: string) => {
      if (id === "section" && value) p.onSection(value);
      else if (id === "links" && value) p.onKind(value as GraphEdgeKind);
      else if (id === "connected") p.onConnected();
      else if (id === "depth" && value) p.onDepth(Number(value));
      else if (id === "arrange") p.onArrange();
    },
  });
  return <div hidden data-native-page="graph" />;
}
