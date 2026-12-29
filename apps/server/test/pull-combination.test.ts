// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it, vi } from "vitest";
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
