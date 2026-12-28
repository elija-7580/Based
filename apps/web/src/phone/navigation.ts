// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { navAvailable, type NavID, type NavOpts } from "../shell/sidebarNav.js";
import type { Route } from "../shell/router.js";

export type Area = NavID;

export const PLACE_LABEL: Record<Area, string> = {
  home: "Home", notifications: "Inbox", tasks: "Tasks", library: "Library", search: "Search",
  projects: "Projects", chat: "Chat", team: "Agents", drive: "Drive", graph: "Graph", coding: "Coding",
  foryou: "For you", mail: "Mail", calendar: "Calendar", calls: "Meetings", customers: "People", apps: "Apps",
  connections: "Connections", settings: "Settings", trash: "Trash", templates: "Templates",
};

// Was die Suche mit leerem Feld als Orte zeigt: zuerst, was man unterwegs nachschaut, zuletzt das Verwalten.
const places: Area[] = ["calendar", "mail", "library", "tasks", "team", "projects", "settings", "chat", "calls", "customers", "drive", "apps", "connections", "templates", "graph", "foryou", "coding", "trash"];

// Home, Eingang und Suche stehen fest. Der eine Ort dazwischen lässt sich in den Einstellungen wählen.
const shortcuts: Area[] = ["tasks", "calendar", "mail", "chat", "team", "library", "drive", "connections", "settings"];

export function phoneNavigation(opts: NavOpts, choice?: string | null) {
  const available = (id: Area) => navAvailable(id, opts);
  const tabs: Area[] = ["home", available("notifications") ? "notifications" : "library"];
  const options = available("tasks") ? shortcuts.filter((id) => available(id) && !tabs.includes(id)) : [];
  const shortcut = options.find(id => id === choice) ?? options[0];
  if (shortcut) tabs.push(shortcut);
  tabs.push("search");
  return { tabs, shortcut, options, places: places.filter(id => !tabs.includes(id) && available(id)) };
}

/**
 * Reiter der iPhone-App, oben als Kapseln (Elijá, 25.12.2026: „schau dir bitte von der neuen mobile app von notion was
 * ab“): Home, Eingang, der gewählte Ort, Chat. Die Suche ist dort kein Ort, sondern der runde Knopf unten links.
 */
export function capsuleNavigation(opts: NavOpts, choice?: string | null) {
  const found = phoneNavigation(opts, choice === "chat" ? undefined : choice);
  const tabs = found.tabs.filter((id): id is Exclude<Area, "search"> => id !== "search");
  if (navAvailable("chat", opts) && !tabs.includes("chat")) tabs.push("chat");
  // Chat steht hier schon fest. Als Wahl für den dritten Platz bewirkte er nichts (Astra, 26.12.2026, F032).
  return { ...found, tabs, options: found.options.filter((id) => id !== "chat"), places: found.places.filter((id): id is Exclude<Area, "search"> => id !== "search" && !tabs.some((t) => t === id)) };
}

export function currentArea(route: Route): Area {
  switch (route.name) {
    case "page": return "library";
    case "meetings": return "calls";
    case "call": return "calls";
    case "customer": return "customers";
    case "app": return "apps";
    case "agent": return "team";
    case "project": return "projects";
    case "team": return route.tab === "projects" ? "projects" : "team";
    default: return route.name;
  }
}
