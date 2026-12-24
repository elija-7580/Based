// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { routeIcon } from "../components/TabBar.js";
import type { IconName } from "../icons.js";
import type { Route } from "../shell/router.js";
import { PLACE_LABEL, type Area } from "./navigation.js";

export { phoneNavigation } from "./navigation.js";

export function destination(id: Exclude<Area, "search">): Route {
  if (id === "projects") return { name: "team", tab: "projects" };
  if (id === "calls") return { name: "meetings" };
  if (id === "customers") return { name: "customers", view: "people" };
  return { name: id };
}

export function placeIcon(id: Area): IconName {
  return id === "search" ? "search" : id === "projects" ? "teamspace" : id === "customers" ? "person" : routeIcon(destination(id));
}

/** So viele Orte stehen als Kacheln da (zwei Reihen), die übrigen als Zeilen unter dem zuletzt Geöffneten. */
export const PLACE_TILES = 6;

/** Orte der Suche; eine eigene Startseite steht vorn, weil „Home“ am Telefon immer der Überblick ist. */
export function phonePlaces(ids: readonly Area[], homePage: string | undefined, titles: ReadonlyMap<string, string>): { id: string; label: string; icon: IconName }[] {
  return [
    ...(homePage ? [{ id: "home", label: titles.get(homePage)?.trim() || "Home page", icon: "page" as IconName }] : []),
    ...ids.map((id) => ({ id, label: PLACE_LABEL[id], icon: placeIcon(id) })),
  ];
}
