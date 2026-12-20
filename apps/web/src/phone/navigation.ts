// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { navAvailable, type NavID, type NavOpts } from "../shell/sidebarNav.js";
import type { Route } from "../shell/router.js";

export type Area = NavID | "projects";
const groups: { title: string; items: Area[] }[] = [
  { title: "Manage", items: ["settings", "connections"] },
  { title: "Workspace", items: ["library", "tasks", "drive", "graph", "trash"] },
  { title: "Agents", items: ["chat", "team", "projects", "foryou", "coding"] },
  { title: "Communication", items: ["mail", "calendar", "calls", "customers"] },
];

// Keep direct capture, search and the route back home predictable. One personal shortcut
// replaces Tasks. Its previous destination stays accessible in the grouped menu.
const shortcuts: Area[] = ["tasks", "calendar", "mail", "chat", "team", "library", "drive", "connections", "settings"];

export function phoneNavigation(opts: NavOpts, choice?: string | null) {
  const available = (id: Area) => navAvailable(id === "projects" ? "team" : id, opts);
  const tabs: Area[] = ["home", available("notifications") ? "notifications" : "library"];
  const options = available("tasks") ? shortcuts.filter(available) : [];
  const shortcut = options.find(id => id === choice) ?? options[0];
  if (shortcut) tabs.push(shortcut);
  tabs.push("search");
  const more = groups.map(group => ({ ...group, items: group.items.filter(id => !tabs.includes(id) && available(id)) }));
  return { tabs, shortcut, options, more: more.filter(group => group.items.length > 0) };
}

export function currentArea(route: Route, homePage?: string): Area {
  switch (route.name) {
    case "page": return route.id === homePage ? "home" : "library";
    case "meetings": return "calls";
    case "call": return "calls";
    case "customer": return "customers";
    case "agent": return "team";
    case "project": return "projects";
    case "team": return route.tab === "projects" ? "projects" : "team";
    default: return route.name;
  }
}
