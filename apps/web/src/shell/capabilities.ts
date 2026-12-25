// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { jobs, jobsFor, type ManualAction } from "./workspaceJobs.js";
import { domain } from "@based/brain";
import { OBJECT_TYPES } from "@based/core";
import { isGuest } from "./guest.js";
import { linkOf, objectMenu, registerObjectActions, routeOfObject, type ObjectRef } from "./objects.js";

import type { Route } from "./router.js";
import type { IconName } from "../icons.js";
import type { CreateKind } from "./createIntent.js";

export const creation = {
  task: { title: "New task", icon: "tasks", keywords: "todo aufgabe assign agent", route: { name: "tasks" } },
  person: { title: "New person", icon: "person", keywords: "contact customer kontakt people crm", route: { name: "customers" } },
  company: { title: "New company", icon: "buildings", keywords: "organization firma customer crm", route: { name: "customers", view: "companies" } },
  event: { title: "New event", icon: "calendar", keywords: "termin meeting appointment calendar", route: { name: "calendar" } },
  file: { title: "Upload a file", icon: "drive", keywords: "datei pdf image document drive upload", route: { name: "drive" } },
  agent: { title: "New agent", icon: "agent", keywords: "agents team agent", route: { name: "team", tab: "agents" } },
  squad: { title: "New squad", icon: "teamspace", keywords: "agents team squad", route: { name: "team", tab: "squads" } },
  routine: { title: "New routine", icon: "history", keywords: "agents team routine", route: { name: "team", tab: "routines" } },
  plan: { title: "New plan", icon: "graph", keywords: "agents team plan", route: { name: "team", tab: "plans" } },
  project: { title: "New project", icon: "folder", keywords: "goal projekt vorhaben", route: { name: "team", tab: "projects" } },
} as const satisfies Record<CreateKind, { title: string; icon: IconName; keywords: string; route: Route }>;

export const capabilities = new Map(OBJECT_TYPES.map(type => {
  const searchable = type !== "event";
  const relations = domain.LINKABLE.some(t => t === type) ? domain.LINKABLE : [];
  return [type, {
    create: type in creation ? creation[type as CreateKind] : undefined, quickFind: searchable, mention: searchable,
    connected: searchable && relations.length > 0, relations,
    link: (id: string) => linkOf({ type, id }),
    route: (id: string) => routeOfObject({ type, id }),
    actions: objectMenu,
  }] as const;
}));

/** Jeder Eintrag im Menü hat ein Icon (gleiche Kante, Review 3 Feinschliff). */
const JOB_ICON: Partial<Record<ManualAction, string>> = { recall: "search", add_log: "history", notify_user: "bell", person_context: "person", update_rows: "database", update_run: "sync" };

export function registerCapabilities(show: (ref: ObjectRef, job?: ManualAction) => void, external: (id: string) => boolean = () => false) {
  const remove = [...capabilities].map(([type, cap]) => registerObjectActions(type, (ref, _el, ctx) => [
    ...(cap.connected && !isGuest() ? [{ label: "Connected…", icon: "link", run: () => show(ref) }, { label: "Create linked task…", icon: "tasks", run: () => show(ref, "linkedTask") }] : []),
    ...(!isGuest() ? jobsFor(type, type === "run" && external(ref.id)).map(job => ({ label: jobs[job] + "…", icon: JOB_ICON[job] ?? "agent", run: () => show(ref, job) })) : []),
    { label: "Copy Markdown link", icon: "duplicate", run: () => ctx.copy("[" + type + "](" + linkOf(ref).replaceAll(")", "%29").replaceAll("(", "%28") + ")") },
  ]));
  return () => remove.forEach(off => off());
}
