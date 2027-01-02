// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Rechenregeln der Projektübersicht ohne React: Priorität und Zieltag einer Zeile, gespeicherte Ansichten und die
// angehefteten Projekte von Home.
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

type ViewSettings = Omit<SavedProjectView, "name">;
const SETTINGS = ["filter", "search", "layout", "sort", "secondary", "people"] as const;
export function sameView(a: ViewSettings, b: ViewSettings): boolean {
  return SETTINGS.every((key) => a[key] === b[key]);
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

/**
 * Ein Projekt anheften. Nur was Home gerade zeigen kann (`onHome`: aktiv und nicht ausgeblendet), belegt einen der drei
 * Plätze: ein pausiertes Projekt behält seinen Pin, verdrängt aber keinen sichtbaren. `replaced` ist, was weichen musste.
 */
export function pinToHome(pins: readonly string[], id: string, onHome: ReadonlySet<string>): { pins: string[]; replaced: string[] } {
  const others = pins.filter((pin) => pin !== id);
  const replaced = others.filter((pin) => onHome.has(pin)).slice(HOME_PROJECTS - 1);
  return { pins: [id, ...others.filter((pin) => !replaced.includes(pin))], replaced };
}
