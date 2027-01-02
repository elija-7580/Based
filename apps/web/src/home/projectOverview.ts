// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rechenregeln der Projektübersicht ohne React: Priorität, Zieltag und Reihenfolge, sichtbare Angaben, gespeicherte
// Ansichten und die angehefteten Projekte von Home.
import { PROJECT_PRIORITY_LEVELS, type ProjectData, type ProjectPriorityLevel, type Rec } from "@based/brain";
import type { SavedProjectView } from "../shell/storage.js";

/** So viele Projekte zeigt Home. */
export const HOME_PROJECTS = 3;
export const PRIORITY_LABEL: Record<ProjectPriorityLevel, string> = { high: "High", medium: "Medium", low: "Low" };

/** Eine neuere Version kann weitere Stufen schreiben: was diese nicht kennt, gilt als nicht gesetzt. */
export function knownPriority(value: unknown): ProjectPriorityLevel | undefined {
  return PROJECT_PRIORITY_LEVELS.find((level) => level === value);
}

/** Hoch zuerst, ohne Priorität zuletzt. */
export function comparePriority(a: unknown, b: unknown): number {
  const rank = (value: unknown) => { const level = knownPriority(value); return level ? PROJECT_PRIORITY_LEVELS.indexOf(level) : PROJECT_PRIORITY_LEVELS.length; };
  return rank(a) - rank(b);
}

/** Der nächste Zieltag zuerst, ohne Zieltag zuletzt. Kalendertage vergleichen sich als Text. */
export function compareTarget(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a < b ? -1 : 1;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Der Zieltag ist vorbei und das Projekt noch nicht fertig. Am Tag selbst ist es nicht überfällig. */
export function targetMissed(project: Rec<ProjectData>, now: Date): boolean {
  const day = project.data.targetDay;
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return !!day && project.data.status !== "done" && day < today;
}

/**
 * Reihenfolgen im Menü Sort. „priority“ hieß schon vor der Priorität eines Projekts so und ordnet weiter nach dem, was wartet
 * oder läuft: gespeicherte Ansichten behalten damit ihre Folge. Eine unbekannte Kennung ordnet wie „priority“, auch in älteren Versionen.
 */
export const PROJECT_SORTS: readonly { id: string; label: string }[] = [
  { id: "level", label: "Priority" }, { id: "priority", label: "Needs you first" }, { id: "target", label: "Target date" },
  { id: "name", label: "Name A–Z" }, { id: "updated", label: "Recently changed" }, { id: "tasks", label: "Most open tasks" },
];
export const DEFAULT_SORT = "level";
export const DEFAULT_SECONDARY = "priority";

export interface SortableProject {
  p: Rec<ProjectData>;
  /** Was wartet, läuft oder ansteht (`ProjectBranch.priority`); kleiner heißt weiter oben. */
  rank: number;
}

/** Erst die gewählte Reihenfolge, dann die gewählte zweite. Nur was danach noch gleich ist, entscheidet die Übersicht selbst. */
export function compareProjects(sort: string, secondary: string, openTasks: (id: string) => number): (a: SortableProject, b: SortableProject) => number {
  const by = (key: string, a: SortableProject, b: SortableProject): number => {
    switch (key) {
      case "level": return comparePriority(a.p.data.priority, b.p.data.priority);
      case "target": return compareTarget(a.p.data.targetDay, b.p.data.targetDay);
      case "name": return a.p.name.localeCompare(b.p.name);
      case "updated": return b.p.updatedAt - a.p.updatedAt;
      case "tasks": return openTasks(b.p.id) - openTasks(a.p.id);
      default: return a.rank - b.rank;
    }
  };
  return (a, b) => by(sort, a, b) || by(secondary, a, b) || by("priority", a, b) || by("updated", a, b) || by("name", a, b);
}

export type ProjectColumnID = "goal" | "next" | "people" | "tasks" | "status" | "priority" | "target" | "budget";
export interface ProjectColumn { id: ProjectColumnID; label: string }
/** Was eine Zeile neben dem Namen zeigen kann. Der Name steht immer da. */
const PROJECT_COLUMNS: readonly ProjectColumn[] = [
  { id: "goal", label: "Goal" }, { id: "next", label: "Next step" }, { id: "people", label: "People" }, { id: "tasks", label: "Progress" },
  { id: "status", label: "Status" }, { id: "priority", label: "Priority" }, { id: "target", label: "Target date" }, { id: "budget", label: "Monthly budget" },
];
/** Die Listen sind einzeilig, und wo nach Status gruppiert ist, steht er schon über der Gruppe. */
const NOT_SHOWN: Readonly<Record<string, readonly ProjectColumnID[]>> = {
  list: ["goal", "next", "people"], grouped: ["goal", "next", "people", "status"], board: ["status"],
};
/** Nur Angaben, deren Häkchen in dieser Darstellung etwas ändert. */
export function columnsIn(layout: string): ProjectColumn[] {
  return PROJECT_COLUMNS.filter((column) => !NOT_SHOWN[layout]?.includes(column.id));
}

/**
 * Die ausgeblendeten Angaben einer Ansicht, geordnet und ohne Doppelte. Kennungen einer neueren Version bleiben stehen und
 * bewirken hier nichts. People hat sein eigenes, älteres Feld.
 */
export function hiddenIn(view: { hidden?: unknown }): string[] {
  const hidden: readonly unknown[] = Array.isArray(view.hidden) ? view.hidden : [];
  return [...new Set(hidden.filter((id): id is string => typeof id === "string" && id !== "people"))].sort();
}

export type ViewSettings = Omit<SavedProjectView, "name">;
const SETTINGS = ["filter", "search", "layout", "sort", "secondary", "people"] as const;
const settingsKey = (view: ViewSettings): string => JSON.stringify([...SETTINGS.map((key) => view[key]), hiddenIn(view)]);
export function sameView(a: ViewSettings, b: ViewSettings): boolean {
  return settingsKey(a) === settingsKey(b);
}

/** Der Stand einer gespeicherten Ansicht als Text: gleich nur, wenn Name und alle Einstellungen gleich sind. */
export function viewVersion(view: SavedProjectView): string {
  return JSON.stringify([view.name, settingsKey(view)]);
}

/** Die Ansicht mit diesem Namen, auch in anderer Groß- und Kleinschreibung; die genaue Schreibweise geht vor. */
export function viewNamed(views: readonly SavedProjectView[], name: string): SavedProjectView | undefined {
  const wanted = name.trim();
  return views.find((view) => view.name === wanted) ?? views.find((view) => view.name.toLocaleLowerCase() === wanted.toLocaleLowerCase());
}

/** Speichern ersetzt die gleichnamige Ansicht an ihrer Stelle, sonst kommt sie ans Ende. */
export function withView(views: readonly SavedProjectView[], view: SavedProjectView): SavedProjectView[] {
  const old = viewNamed(views, view.name);
  return old ? views.map((each) => each === old ? view : each) : [...views, view];
}

/** Die Ansicht, die ein Fenster zuletzt angewendet oder gespeichert hat, und ihr Stand in dem Moment. */
export interface AppliedView { name: string; version: string }

/**
 * Steht unter dem Namen etwas anderes, als dieses Fenster kennt? Bekannt ist der Stand beim Anwenden, für jede andere
 * Ansicht der beim Öffnen des Formulars (`seen`). Dann darf weder Speichern noch Löschen still darübergehen.
 */
export function changedElsewhere(stored: SavedProjectView, seen: readonly SavedProjectView[], applied: AppliedView): boolean {
  const known = viewNamed(seen, stored.name);
  if (!known) return true;
  const own = applied.version && viewNamed(seen, applied.name) === known ? applied.version : viewVersion(known);
  return own !== viewVersion(stored);
}

/**
 * Ein Projekt anheften. Nur was Home gerade zeigen kann (`onHome`: aktiv und nicht ausgeblendet), belegt einen der drei
 * Plätze: ein pausiertes Projekt behält seinen Pin, verdrängt aber keinen sichtbaren. `replaced` ist, was weichen musste.
 */
export function pinToHome(pins: readonly string[], id: string, onHome: ReadonlySet<string>): { pins: string[]; replaced: string[] } {
  const others = pins.filter((pin) => pin !== id);
  const replaced = others.filter((pin) => onHome.has(pin)).slice(HOME_PROJECTS - 1);
  return { pins: [id, ...others.filter((pin) => !replaced.includes(pin))], replaced };
}
