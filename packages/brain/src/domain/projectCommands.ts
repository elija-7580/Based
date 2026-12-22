// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Projekt-Befehle (docs/architecture/task-project-migration.md, Teil 2): lesen, Vorschläge sehen, ausdrücklich verbinden.
// 22.12.2026: Roadmap lesen und Meilensteine anlegen, ändern, entfernen (roadmap.ts).
import { z } from "zod";
import { defineCommand, fail, ok, type CommandResult } from "./command.js";
import { linkProjectOption, listProjects, proposeProjectLinks, unlinkProjectOption, type LinkProposal, type ProjectView } from "./projects.js";
import { addMilestone, MILESTONE_NAME_MAX, projectRoadmap, removeMilestone, updateMilestone, type Milestone, type ProjectRoadmap } from "./roadmap.js";

const id = z.string().trim().min(1).max(200);
const linkInput = z.strictObject({ projectID: id, databaseID: id, optionID: id });

export const projectList = defineCommand({
  name: "project.list",
  summary: "List agent projects and tracker project options with counts of tasks, runs, requests, routines and plans.",
  permission: "tasks.read", effect: "none", repeat: "safe",
  input: z.strictObject({}),
  run: (ctx): CommandResult<ProjectView[]> => ok(listProjects(ctx.store), false),
});

export const projectProposeLinks = defineCommand({
  name: "project.proposeLinks",
  summary: "Show which tracker project options could belong to which agent project. Never links anything by itself.",
  permission: "tasks.read", effect: "none", repeat: "safe",
  input: z.strictObject({}),
  run: (ctx): CommandResult<LinkProposal[]> => ok(proposeProjectLinks(ctx.store), false),
});

const guarded = (f: () => boolean): CommandResult<{ linked: boolean }> => {
  try {
    const changed = f();
    return ok({ linked: true }, changed);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return fail(/already belongs/.test(m) ? "conflict" : "not-found", m);
  }
};

export const projectLink = defineCommand({
  name: "project.link",
  summary: "Link a tracker project option to an agent project (explicit confirmation; one project per option).",
  permission: "tasks.write", effect: "workspace", repeat: "idempotent",
  input: linkInput,
  run: (ctx, i) => guarded(() => linkProjectOption(ctx.store, i.projectID, { databaseID: i.databaseID, optionID: i.optionID })),
});

export const projectUnlink = defineCommand({
  name: "project.unlink",
  summary: "Remove the link between a tracker project option and an agent project.",
  permission: "tasks.write", effect: "workspace", repeat: "idempotent",
  input: linkInput,
  run: (ctx, i) => {
    const changed = unlinkProjectOption(ctx.store, i.projectID, { databaseID: i.databaseID, optionID: i.optionID });
    return ok({ linked: false }, changed);
  },
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a calendar day like 2027-01-31.");
const milestoneName = z.string().trim().min(1).max(MILESTONE_NAME_MAX);
const tried = <T>(f: () => CommandResult<T>): CommandResult<T> => {
  try { return f(); } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return fail(/no longer exists/.test(m) ? "not-found" : /read-only/.test(m) ? "read-only" : "invalid-input", m);
  }
};

export const projectRoadmapRead = defineCommand({
  name: "project.roadmap",
  summary: "Read a project's roadmap: milestones in order of their day, each with the project's tasks due by then, progress and state (done, onTrack, late).",
  permission: "tasks.read", effect: "none", repeat: "safe",
  input: z.strictObject({ projectID: id }),
  run: (ctx, i): CommandResult<ProjectRoadmap> => {
    const r = projectRoadmap(ctx.store, i.projectID, Date.now());
    return r ? ok(r, false) : fail("not-found", "This project no longer exists.");
  },
});

export const projectMilestoneAdd = defineCommand({
  name: "project.milestone.add",
  summary: "Add a milestone (name and calendar day) to a project's roadmap. Tasks are grouped under it by their due date; no task is changed.",
  permission: "tasks.write", effect: "workspace", repeat: "keyed",
  input: z.strictObject({ projectID: id, name: milestoneName, day, id: id.optional() }),
  run: (ctx, i): CommandResult<Milestone> => tried(() => {
    const before = ctx.store.revision;
    const m = addMilestone(ctx.store, i.projectID, { name: i.name, day: i.day, ...(i.id ? { id: i.id } : {}) });
    return ok(m, ctx.store.revision !== before);
  }),
});

export const projectMilestoneUpdate = defineCommand({
  name: "project.milestone.update",
  summary: "Rename a milestone, move its day, or mark it done / not done.",
  permission: "tasks.write", effect: "workspace", repeat: "idempotent",
  input: z.strictObject({ projectID: id, milestoneID: id, name: milestoneName.optional(), day: day.optional(), done: z.boolean().optional() }),
  run: (ctx, i): CommandResult<{ updated: boolean }> => tried(() => {
    const changed = updateMilestone(ctx.store, i.projectID, i.milestoneID, {
      ...(i.name !== undefined ? { name: i.name } : {}), ...(i.day !== undefined ? { day: i.day } : {}), ...(i.done !== undefined ? { done: i.done } : {}),
    }, Date.now());
    return ok({ updated: true }, changed);
  }),
});

export const projectMilestoneRemove = defineCommand({
  name: "project.milestone.remove",
  summary: "Remove a milestone from a project's roadmap. Its tasks stay as they are.",
  permission: "tasks.write", effect: "workspace", repeat: "idempotent",
  input: z.strictObject({ projectID: id, milestoneID: id }),
  run: (ctx, i): CommandResult<{ removed: boolean }> => tried(() => ok({ removed: true }, removeMilestone(ctx.store, i.projectID, i.milestoneID))),
});

export const PROJECT_COMMANDS = [projectList, projectProposeLinks, projectLink, projectUnlink] as const;

/**
 * Roadmap-Befehle. Bewusst noch nicht in `DOMAIN_COMMANDS`: jeder dort eingetragene Befehl wird ein MCP-Werkzeug
 * (tools/domain-tools.ts, „Adding a command must not silently give existing clients a new permission“). Die App ruft
 * sie über den Worker; ob Agenten und MCP-Clients Meilensteine ändern dürfen, ist eine eigene Entscheidung.
 */
export const ROADMAP_COMMANDS = [projectRoadmapRead, projectMilestoneAdd, projectMilestoneUpdate, projectMilestoneRemove] as const;
