// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Projekt-Befehle (docs/architecture/task-project-migration.md, Teil 2): lesen, Vorschläge sehen, ausdrücklich verbinden.
import { z } from "zod";
import { defineCommand, fail, ok, type CommandResult } from "./command.js";
import { linkProjectOption, listProjects, proposeProjectLinks, unlinkProjectOption, type LinkProposal, type ProjectView } from "./projects.js";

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

export const PROJECT_COMMANDS = [projectList, projectProposeLinks, projectLink, projectUnlink] as const;
