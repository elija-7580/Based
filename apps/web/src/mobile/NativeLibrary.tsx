// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Library in der iPhone-App: dieselbe Liste, die auch Tasks und Datenbanken zeichnet (NativeList.tsx, ListScreen.swift).
// Was gefunden, gefiltert und sortiert wird, entscheidet weiter screens/Library.tsx.
import type { LibraryItem } from "@based/core";
import { useState } from "react";
import { commandVisible, featureVisible } from "../shell/beta.js";
import { fromSwift, relative } from "../shell/format.js";
import { nativeRows, pageLead, useNativePart, type NativeChoice } from "./nativeScreens.js";

const PAGE = 150;
type Pick = { value: string; options: NativeChoice[]; pick: (id: string) => void };
type Area = "library" | "customers" | "drive" | "graph" | "meetings" | "templates" | "apps";

export interface NativeLibraryProps {
  items: readonly LibraryItem[]; loading: boolean; failed?: string | undefined; detail: string; filtered: boolean; searching: boolean; readOnly: boolean;
  type: Pick; place: Pick; sort: Pick; order: Pick; favorites: { on: boolean; toggle: () => void };
  onArea?: ((to: Area) => void) | undefined;
  onSearch: (text: string) => void; onOpen: (id: string) => void; onClear: () => void; onRefresh: () => unknown;
  onFavorite: (item: LibraryItem) => void; onDuplicate: (id: string) => void; onMove: (id: string) => void; onTrash: (id: string) => void;
}

/** Die Geschwister der Library, dieselben wie in components/LibraryTabs.tsx. */
export const libraryAreas = (): NativeChoice[] => [
  { id: "library", label: "Pages" }, ...(commandVisible("customers") ? [{ id: "customers", label: "People" }] : []), ...(commandVisible("drive") ? [{ id: "drive", label: "Drive" }] : []),
  ...(commandVisible("apps") ? [{ id: "apps", label: "Apps" }] : []), ...(commandVisible("templates") ? [{ id: "templates", label: "Templates" }] : []), ...(featureVisible("graph") ? [{ id: "graph", label: "Graph" }] : []),
  ...(featureVisible("meetings") && !commandVisible("calls") ? [{ id: "meetings", label: "Meetings" }] : []),
];

const KIND = { page: "Page", database: "Database", row: "Row" } as const;

export function NativeLibrary(p: NativeLibraryProps) {
  const [limit, setLimit] = useState(PAGE);
  const rows = nativeRows(), now = new Date();
  const areas = p.onArea ? libraryAreas() : [];
  const menus: Record<string, Pick> = { place: p.place, sort: p.sort, order: p.order };
  const chosen = (m: Pick) => m.options.map((o) => ({ ...o, on: o.id === m.value }));
  useNativePart("list", p.loading ? undefined : {
    page: "library", title: "Library", detail: p.detail,
    ...(areas.length > 1 ? { tabs: areas, tab: "library" } : {}),
    views: chosen(p.type),
    tools: [
      { id: "favorites", label: "Favorites only", symbol: "star", on: p.favorites.on },
      { id: "place", label: "Location", symbol: "folder", on: p.place.value !== p.place.options[0]!.id, choices: chosen(p.place) },
      { id: "sort", label: "Sort", symbol: "arrow.up.arrow.down", choices: chosen(p.sort) },
      { id: "order", label: "Order", symbol: "arrow.up.and.down.text.horizontal", choices: chosen(p.order) },
    ],
    sections: [{ id: "", rows: p.items.slice(0, limit).map((item) => rows.row({
      id: item.id, title: item.title, detail: [item.libraryType?.name ?? (item.kind === "page" ? "" : KIND[item.kind]), item.location].filter(Boolean).join(" · "),
      end: relative(fromSwift(item.edited), now), lead: pageLead(item.icon, item.kind === "database", item.id),
    }, () => p.onOpen(item.id), p.readOnly ? [] : [
      { id: "favorite", label: item.favorite ? "Remove from Favorites" : "Add to Favorites", symbol: item.favorite ? "star.slash" : "star", edge: "leading", run: () => p.onFavorite(item) },
      { id: "move", label: "Move to…", symbol: "folder", run: () => p.onMove(item.id) },
      { id: "duplicate", label: "Duplicate", symbol: "plus.square.on.square", run: () => p.onDuplicate(item.id) },
      { id: "trash", label: "Move to Trash", symbol: "trash", danger: true, edge: "trailing", leaves: true, run: () => p.onTrash(item.id) },
    ])) }],
    ...(p.searching ? { searching: true as const } : {}), ...(p.items.length > limit ? { more: true as const } : {}),
    ...(p.failed ? { empty: { title: "Couldn't load the library", text: p.failed, symbol: "exclamationmark.triangle" } } : p.items.length ? {}
      : { empty: p.filtered ? { title: "Nothing matches", text: "Try a different search or clear the filters.", button: "Clear search and filters" } : { title: "Nothing here yet", text: "Pages and databases you create show up here.", symbol: "books.vertical" } }),
  }, {
    ...rows.on,
    view: (id: string) => { setLimit(PAGE); p.type.pick(id); },
    tool: (id: string, value?: string) => { if (id === "favorites") p.favorites.toggle(); else if (value) menus[id]?.pick(value); },
    search: (text: string) => { setLimit(PAGE); p.onSearch(text); }, tab: (id: string) => p.onArea?.(id as Area),
    more: () => setLimit((n) => n + PAGE), clear: p.onClear, refresh: p.onRefresh,
  });
  return <div hidden data-native-page="list:library" />;
}
