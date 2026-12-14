// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { jobs, jobsFor, type ManualAction } from "./workspaceJobs.js";
import { domain } from "@based/brain";
import { OBJECT_TYPES } from "@based/core";
import { isGuest } from "./guest.js";
import { linkOf, objectMenu, registerObjectActions, routeOfObject, type ObjectRef } from "./objects.js";

type Kind = typeof OBJECT_TYPES[number];
const creation: Partial<Record<Kind, string>> = {
  page: "new-page", task: "new-task", person: "new-person", company: "new-company",
  event: "new-event", file: "new-file",
};

export const capabilities = new Map(OBJECT_TYPES.map(type => {
  const searchable = type !== "event";
  const relations = domain.LINKABLE.some(t => t === type) ? domain.LINKABLE : [];
  return [type, {
    create: creation[type], quickFind: searchable, mention: searchable,
    connected: searchable && relations.length > 0, relations,
    link: (id: string) => linkOf({ type, id }),
    route: (id: string) => routeOfObject({ type, id }),
    actions: objectMenu,
  }] as const;
}));

export function registerCapabilities(show: (ref: ObjectRef, job?: ManualAction) => void, external: (id: string) => boolean = () => false) {
  const remove = [...capabilities].map(([type, cap]) => registerObjectActions(type, (ref, _el, ctx) => [
    ...(cap.connected && !isGuest() ? [{ label: "Connected…", icon: "link", run: () => show(ref) }, { label: "Create linked task…", run: () => show(ref, "linkedTask") }] : []),
    ...(!isGuest() ? jobsFor(type, type === "run" && external(ref.id)).map(job => ({ label: jobs[job] + "…", run: () => show(ref, job) })) : []),
    { label: "Copy Markdown link", run: () => ctx.copy("[" + type + "](" + linkOf(ref).replaceAll(")", "%29").replaceAll("(", "%28") + ")") },
  ]));
  return () => remove.forEach(off => off());
}
