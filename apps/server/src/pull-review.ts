// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { getRecord, pathWithin, PROJECT_TYPE, type CodingSessions, type GithubChecks, type ProjectData } from "@based/brain";
import type { WorkspaceStore } from "@based/core";
import { allowedFolder } from "./agent-hosts.js";
import { reviewCombination, sameCombination, type PullInput } from "./pull-combination.js";
import { error, json, type Router } from "./router.js";

const sha = z.string().regex(/^[0-9a-f]{40}$/);
const number = z.number().int().positive().max(999999999);
const input = z.object({ repository: z.string(), number, base: sha, target: z.string(), head: sha });
const query = z.object({ projectID: z.string().min(1), repository: z.string(), numbers: z.array(number).min(2).max(16),
  checker: z.boolean().optional(), expected: z.array(input).min(2).max(16).optional() });
const pull = z.object({ number, title: z.string(), state: z.literal("open"), head: z.object({ sha }),
  base: z.object({ sha, ref: z.string().min(1), repo: z.object({ full_name: z.string() }) }) });

export interface ReviewPermission { projectID: string; folder: string; executable: string }

// A server-installed, project-specific checker, never a command or script chosen by the browser or a pull.
// Its contract is exit 0 only for completed checks, 1 for failed checks, any other exit for incomplete checks.
function run(executable: string, cwd: string, signal: AbortSignal) {
  return new Promise<"passed" | "failed" | "unchecked">(resolve => {
    const child = execFile(executable, [], { cwd, env: { PATH: "/usr/bin:/bin", LANG: "C" },
      timeout: 120_000, killSignal: "SIGKILL", signal }, err =>
      resolve(!err ? "passed" : err.code === 1 ? "failed" : "unchecked"));
    child.stdin?.end();
  });
}

interface Source {
  coding: CodingSessions | undefined;
  store: WorkspaceStore;
  project(repo: string): string | undefined;
  permission(repo: string): ReviewPermission | undefined;
  read(path: string, signal: AbortSignal): Promise<Response>;
  checks(repo: string, head: string, signal: AbortSignal): Promise<GithubChecks | undefined>;
  stop: AbortSignal;
}

export function registerPullReview(router: Router, src: Source) {
  const running = new Set<string>();
  router.add("POST", "/coding/pull-combination", async ({ body, signal: client }) => {
    let value: unknown;
    try { value = JSON.parse(body.toString("utf8")); } catch { return error("Invalid request.", 400); }
    const request = query.safeParse(value);
    if (!request.success) return error("Choose 2–16 pull requests.", 400);
    const { projectID, repository, numbers, expected } = request.data;
    if (new Set(numbers).size !== numbers.length) return error("Choose different pull requests.", 400);
    const folder = () => {
      const project = getRecord<ProjectData>(src.store, PROJECT_TYPE, projectID)?.data;
      if (src.store.isReadOnly || !src.coding || src.project(repository) !== projectID || project?.status !== "active"
        || !project.codeFolder || !isAbsolute(project.codeFolder)) return;
      return allowedFolder(src.coding, project.codeFolder);
    };
    const root = folder();
    if (!root) return error("Check the project repository and allowed code folder.", 403);
    const authorized = () => {
      const p = src.permission(repository);
      if (!p || p.projectID !== projectID || p.folder !== root || !isAbsolute(p.executable)) return;
      try {
        const path = realpathSync(p.executable);
        if (!pathWithin(root, path)) return path;
      } catch { /* Missing checker means unchecked. */ }
    };
    const signal = AbortSignal.any([client, src.stop, AbortSignal.timeout(180_000)]);
    const read = async () => {
      if (folder() !== root) return [];
      const rows = await Promise.all(numbers.map(async n => {
        const res = await src.read("/repos/" + repository + "/pulls/" + n, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
        if (!res.ok) throw Error();
        const row = pull.parse(await res.json());
        if (row.number !== n || row.base.repo.full_name.toLowerCase() !== repository) throw Error();
        return { repository, number: n, target: row.base.ref, base: row.base.sha, head: row.head.sha, title: row.title };
      }));
      return folder() === root ? rows : [];
    };
    if (expected && running.has(root)) return error("A review is already running.", 409);
    if (expected) running.add(root);
    try {
      const rows = await read();
      if (!expected) {
        if (!sameCombination(rows, rows)) return json({ message: "Choose open pull requests with the same target branch and base." });
        const details = await Promise.all(rows.map(async row => ({ ...row,
          checks: await src.checks(repository, row.head, AbortSignal.any([signal, AbortSignal.timeout(15000)])) ?? "unknown" })));
        if (folder() !== root) return error("Project changed.", 409);
        return json({ rows: details, checker: !!authorized() });
      }
      const executable = authorized();
      if (!sameCombination(expected, rows) || request.data.checker !== !!executable) return json({ status: "stale", inputs: expected });
      let first = true;
      return json(await reviewCombination({ root, signal,
        read: async (): Promise<PullInput[]> => {
          if (first) { first = false; return rows; }
          return authorized() === executable ? read() : [];
        },
        check: async (cwd, abort) => executable && authorized() === executable && folder() === root
          ? run(executable, cwd, abort) : "unchecked" }));
    } catch { return error("Could not verify the selected pull requests.", 502); }
    finally { if (expected) running.delete(root); }
  }, { bodyLimit: 16 * 1024 });
}
