// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was die Projektübersicht gerade zeigt: Filter, Suche, Darstellung, Reihenfolge und sichtbare Angaben. Der Stand gilt für
// dieses Fenster und bleibt stehen, wenn man ein Projekt öffnet und zurückkommt. Benannte Ansichten liegen auf dem Gerät.
import { useListPreference } from "../shell/batchSelection.js";
import { workspaceKey } from "../shell/localWorkspace.js";
import type { SavedProjectView } from "../shell/storage.js";
import { DEFAULT_SECONDARY, DEFAULT_SORT, hiddenIn, viewVersion, type AppliedView, type ProjectColumnID, type ViewSettings } from "./projectOverview.js";

export interface ProjectViewState {
  current: ViewSettings;
  /** Name und Stand der zuletzt angewendeten oder gespeicherten Ansicht; leer, wenn es keine gibt. */
  applied: AppliedView;
  setFilter: (filter: string) => void;
  setSearch: (search: string) => void;
  setLayout: (layout: string) => void;
  /** Die erste Reihenfolge. War sie bisher die zweite, tauschen beide. */
  setSort: (sort: string) => void;
  setSecondary: (secondary: string) => void;
  shows: (column: ProjectColumnID) => boolean;
  showColumn: (column: ProjectColumnID, on: boolean) => void;
  apply: (view: SavedProjectView) => void;
  setApplied: (view: SavedProjectView | undefined) => void;
}

export function useProjectViews(): ProjectViewState {
  const [filter, setFilter] = useListPreference(workspaceKey("projects.filter"), "all");
  const [search, setSearch] = useListPreference(workspaceKey("projects.search"));
  const [layout, setLayout] = useListPreference(workspaceKey("projects.layout"), "table");
  const [sort, setFirst] = useListPreference(workspaceKey("projects.sort"), DEFAULT_SORT);
  const [secondary, setSecondary] = useListPreference(workspaceKey("projects.secondary"), DEFAULT_SECONDARY);
  const [people, setPeople] = useListPreference(workspaceKey("projects.people"), "show");
  const [columns, setColumns] = useListPreference(workspaceKey("projects.columns"));
  const [name, setName] = useListPreference(workspaceKey("projects.viewName"));
  const [version, setVersion] = useListPreference(workspaceKey("projects.viewVersion"));

  const hidden = hiddenIn({ hidden: columns.split(",").filter(Boolean) });
  const setHidden = (ids: readonly string[]) => setColumns(hiddenIn({ hidden: ids }).join(","));
  const setApplied = (view: SavedProjectView | undefined) => {
    setName(view?.name ?? "");
    setVersion(view ? viewVersion(view) : "");
  };
  return {
    // Ohne ausgeblendete Angaben sieht eine gespeicherte Ansicht aus wie bisher.
    current: { filter, search, layout, sort, secondary, people: people === "show", ...(hidden.length ? { hidden } : {}) },
    applied: { name, version },
    setFilter, setSearch, setLayout, setSecondary, setApplied,
    setSort: (next) => {
      if (next === secondary) setSecondary(sort);
      setFirst(next);
    },
    shows: (column) => column === "people" ? people === "show" : !hidden.includes(column),
    showColumn: (column, on) => {
      if (column === "people") setPeople(on ? "show" : "hide");
      else setHidden(on ? hidden.filter((id) => id !== column) : [...hidden, column]);
    },
    apply: (view) => {
      setFilter(view.filter); setSearch(view.search); setLayout(view.layout); setFirst(view.sort); setSecondary(view.secondary);
      setPeople(view.people ? "show" : "hide"); setHidden(hiddenIn(view)); setApplied(view);
    },
  };
}
