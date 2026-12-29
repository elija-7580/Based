// BSD-486: Alte Links und Tabs auf Ansichten, die dieser Build oder diese Einstellung ausblendet (#meetings, #graph,
// #coding im Beta-Build; #chat, #tasks, #agent-…, #project-… ohne AI), landen auf Home – und die Adresse wird per
// replaceState zu #home, damit Neuladen und Zurück nicht wieder auf die ausgeblendete Ansicht führen.
import { commandVisible } from "./beta.js";
import { guestAllowsRoute } from "./guestScope.js";
import type { Route } from "./router.js";

const GATED = new Set<Route["name"]>(["graph", "meetings", "coding", "calendar", "calls", "call", "customers", "customer", "connections", "mail", "foryou", "notifications", "drive", "tasks", "templates", "apps", "app"]);
const AI_ROUTES = new Set<Route["name"]>(["chat", "team", "coding", "agent", "project", "foryou"]);

/**
 * Ist diese Ansicht hier ausgeblendet? Dann führt die Shell auf Home (nicht in die Library). Im Gast-Tab ist alles
 * ausgeblendet, was nicht geteilt ist (shell/guestScope.ts); die Shell führt dann auf die geteilte Seite.
 */
export function hiddenRoute(r: Route, ai: boolean, visible: (id: string) => boolean = commandVisible, allowed: (r: Route) => boolean = guestAllowsRoute): boolean {
  if (!allowed(r)) return true;
  if (GATED.has(r.name) && !visible(r.name)) return true;
  if (r.name === "foryou" && !r.at) return !visible("notifications");
  return !ai && AI_ROUTES.has(r.name);
}
