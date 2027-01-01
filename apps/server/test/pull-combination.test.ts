// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it, vi } from "vitest";
import { AgentStore, CodingSessions } from "@based/brain";
import { githubFromEnv } from "../src/github.js";
import { startApp, post } from "./helpers.js";
import { reviewCombination, sameCombination } from "../src/pull-combination.js";

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "based-combination-test-")));
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test",
    "-c", "user.email=test@localhost", "-c", "commit.gpgSign=false", ...args], { cwd: root, encoding: "utf8" }).trim();
  const write = (name: string, value: string) => writeFileSync(join(root, name), value);
  const commit = () => { git("add", "."); git("commit", "-qm", "test"); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "main");
  write("a", "0"); write("b", "0");
  const base = commit();
  const change = (name: string, key: string, value: string) => {
    git("checkout", "-qb", name, base); write(key, value); return commit();
  };
  const pulls = [change("one", "a", "1"), change("two", "b", "1"), change("three", "a", "2")]
    .map((head, i) => ({ number: i + 1, base, head, repository: "user/app", target: "main" }));
  git("checkout", "-q", "main");
  write("a", "unsaved");
  return { root, git, pulls, read: async () => pulls.slice(0, 2), signal: new AbortController().signal,
    clean: () => rmSync(root, { recursive: true, force: true }) };
}

it("catches individually passing changes that fail together, without touching the original checkout", async () => {
  const f = fixture();
  try {
    const before = f.git("show-ref");
    const verdict = (a: string, b: string) => Number(a) + Number(b) > 1 ? "failed" as const : "passed" as const;
    for (const p of await f.read()) expect(verdict(f.git("show", p.head + ":a"), f.git("show", p.head + ":b"))).toBe("passed");
    let isolated = "";
    const result = await reviewCombination({ ...f, check: async cwd => {
      isolated = cwd;
      return verdict(readFileSync(join(cwd, "a"), "utf8"), readFileSync(join(cwd, "b"), "utf8"));
    } });
    expect(result.status).toBe("failed");
    expect(isolated).toBeTruthy();
    expect(existsSync(isolated)).toBe(false);
    expect(f.git("show-ref")).toBe(before);
    expect(readFileSync(join(f.root, "a"), "utf8")).toBe("unsaved");
    expect(sameCombination(result.inputs, result.inputs.slice().reverse())).toBe(false);
  } finally { f.clean(); }
});

it("reports conflicts before checks, rejects mixed targets and never counts absent checks as success", async () => {
  const f = fixture(), check = vi.fn(async () => "passed" as const);
  try {
    expect((await reviewCombination(f)).status).toBe("unchecked");
    expect(await reviewCombination({ ...f, check, read: async () => [f.pulls[0]!, f.pulls[2]!] }))
      .toMatchObject({ status: "conflict", conflictingPull: 3, files: ["a"] });
    expect(check).not.toHaveBeenCalled();
    expect((await reviewCombination({ ...f, check })).status).toBe("passed");
    f.pulls[0]!.target = "other";
    await expect(reviewCombination(f)).rejects.toThrow("one repository");
  } finally { f.clean(); }
});

it("invalidates old results after a base update and cleans up after cancellation", async () => {
  const f = fixture(), abort = new AbortController();
  try {
    let dir = "";
    expect((await reviewCombination({ ...f, signal: abort.signal, check: async cwd => {
      dir = cwd; abort.abort(); return "passed";
    } })).status).toBe("aborted");
    expect(dir).toBeTruthy();
    expect(existsSync(dir)).toBe(false);
    expect((await reviewCombination({ ...f, check: async () => {
      for (const row of f.pulls) row.base = f.pulls[0]!.head;
      return "passed";
    } })).status).toBe("stale");
  } finally { f.clean(); }
});

it("previews GitHub tips, checks the exact authorized project snapshot and refuses stale or unauthorized input", async () => {
  const f = fixture();
  const projectID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", repository = "user/app";
  const config = githubFromEnv({ BASED_GITHUB_TOKEN: "fixture", BASED_GITHUB_PROJECTS: JSON.stringify({
    [repository]: { projectID, review: { folder: f.root, executable: "/usr/bin/true" } },
  }) })!;
  const coding = new CodingSessions({ roots: [f.root], agents: () => [], connect: async () => { throw Error(); } });
  const app = await startApp({ scheduleEvery: false, coding, github: { ...config, fetch: async url => {
    const path = new URL(String(url)).pathname;
    const row = f.pulls.find(p => path.endsWith("/pulls/" + p.number));
    if (row) return Response.json({ number: row.number, title: "PR " + row.number, state: "open",
      head: { sha: row.head }, base: { ref: row.target, sha: row.base, repo: { full_name: repository } } });
    return Response.json(path.endsWith("/status") ? { statuses: [] } : { check_runs: [{ status: "completed", conclusion: "success" }] });
  } } });
  try {
    const agents = new AgentStore(app.sync.store);
    agents.createProject("Site", { id: projectID });
    const data = { projectID, repository, numbers: [1, 2], checker: true };
    const check = (patch: object) => post(app.url + "/coding/pull-combination", { ...data, ...patch });
    expect((await check({})).status).toBe(403);
    agents.updateProject(projectID, { codeFolder: f.root });
    expect((await check({ repository: "other/app" })).status).toBe(403);
    expect((await check({ numbers: [1, 1] })).status).toBe(400);
    const expected = await f.read();
    expect((await check({})).body).toMatchObject({ rows: expected.map(p => ({ ...p, checks: "passing" })), checker: true });
    expect((await check({ expected, numbers: [2, 1] })).body?.status).toBe("stale");
    expect((await check({ expected })).body?.status).toBe("passed");
    config.reviews![repository]!.executable = "/usr/bin/false";
    expect((await check({ expected })).body?.status).toBe("failed");
    delete config.reviews![repository];
    expect((await check({ expected })).body?.status).toBe("stale");
    expect((await check({ expected, checker: false })).body?.status).toBe("unchecked");
    expect((await check({ numbers: [1, 3], checker: false, expected: [f.pulls[0], f.pulls[2]] })).body)
      .toMatchObject({ status: "conflict", conflictingPull: 3, files: ["a"] });
    expect(readFileSync(join(f.root, "a"), "utf8")).toBe("unsaved");
  } finally { await app.close(); f.clean(); }
});
