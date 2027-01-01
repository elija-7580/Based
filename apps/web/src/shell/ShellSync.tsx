// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was die App im Hintergrund aus dem Zustand weitergibt (Chat-Kontext, Kalender, Desktop-Hinweise). Es zeichnet nichts
// und steht deshalb neben der App: Titel und Läufe ändern sich beim Synchronisieren ständig, die App liest sie nicht.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Route } from "./router.js";
import { contextOfRoute, setRouteContext } from "../chat/viewContext.js";
import { syncConfig } from "./storage.js";
import { watchSecurityAlerts } from "./securityAlerts.js";
import { desktopAlerts, newUnseen, showDesktopAlerts } from "../inbox/alerts.js";
import type { StoreClient } from "../worker/client.js";
import { initialSnapshot } from "../worker/initialSnapshot.js";
import { useShell, useTitle } from "./shellState.js";

export function ShellSync({ client, route, inboxOn, onNavigate }: { client: StoreClient; route: Route; inboxOn: boolean; onNavigate: (r: Route) => void }) {
  const ready = useShell(client, (s) => s.ready);
  const agents = useShell(client, (s) => s.agents);
  const state = useShell(client, (s) => s.status.state);
  // „KI überall“: der Chat weiß, welcher Bereich oder welche Seite offen ist (chat/viewContext.ts).
  const title = useTitle(client, route.name === "page" ? route.id : undefined);
  const project = route.name === "project" ? agents?.projects.find((p) => p.id === route.id)?.name : undefined;
  useEffect(() => setRouteContext(contextOfRoute(route, client.getState().titles, () => project)), [route, client, title, project]);
  // Eingang (Benachrichtigungen, „For you“): mit dem Workspace abgleichen, solange die App offen ist – auch ohne AI
  // (fällige Zeilen, Termine). Neues meldet sich als Desktop-Hinweis, wenn eingeschaltet und Based im Hintergrund ist.
  useEffect(() => {
    if (!ready) return;
    if (!agents && !inboxOn) void initialSnapshot(client, "agents").catch(() => undefined);
    // Der Kalender-Speicher (ICS, Zeitzonen) gehört nicht zum Startskript; die Aufrufe bleiben in ihrer Reihenfolge.
    const events = agents?.workspaceEvents ?? [], writable = state !== "readonly";
    void import("../calendar/store.js").then(({ calendarStore }) => calendarStore().setWorkspace(events, writable), () => undefined);
  }, [client, agents, ready, state, inboxOn]);
  const known = useRef<Set<string> | undefined>(undefined);
  const go = useRef(onNavigate);
  go.current = onNavigate;
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const alerts = useSyncExternalStore(desktopAlerts.subscribe, desktopAlerts.get);
  useEffect(() => {
    if (!ready || !server || !alerts) return;
    return watchSecurityAlerts(server, () => go.current({ name: "settings", page: "activity" }));
  }, [ready, server, alerts]);
  const list = agents?.notifications;
  useEffect(() => {
    if (!list) return;
    const next = newUnseen(known.current, list);
    known.current = next.known;
    if (next.fresh.length) showDesktopAlerts(next.fresh, () => go.current({ name: "notifications" }));
  }, [list]);
  return null;
}
