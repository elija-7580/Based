// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { navAvailable, type NavID, type NavOpts } from "../shell/sidebarNav.js";
import type { Route } from "../shell/router.js";

export type Area = NavID | "projects";
const groups: { title: string; items: Area[] }[] = [
  { title: "Workspace", items: ["projects", "chat", "team", "library", "drive", "graph", "coding", "foryou"] },
  { title: "Communication", items: ["mail", "calendar", "calls", "customers"] },
  { title: "Manage", items: ["connections", "settings", "trash"] },
];

export function phoneNavigation(opts: NavOpts) {
  const available = (id: Area) => navAvailable(id === "projects" ? "team" : id, opts);
  const tabs: Area[] = ["home", available("notifications") ? "notifications" : "library"];
  if (available("tasks")) tabs.push("tasks");
  tabs.push("search");
  const more = groups.map(group => ({ ...group, items: group.items.filter(id => !tabs.includes(id) && available(id)) }));
  return { tabs, more: more.filter(group => group.items.length > 0) };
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
