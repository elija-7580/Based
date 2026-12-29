// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodingSessions } from "@based/brain";
import { expect, test } from "vitest";
import { SessionGit } from "../src/session-git.js";

function project() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "worktree-test-")));
  const root = join(home, "project");
  mkdirSync(root);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" });
  git(root, "init", "-q");
  writeFileSync(join(root, "main"), "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "fixture");
  const exclude = join(root, ".git/info/exclude");
  writeFileSync(exclude, "private.txt");
  const sessions = new SessionGit(new CodingSessions({ roots: [home], agents: () => [], connect: async () => { throw Error(); } }));
  return { home, root, git, sessions, exclude, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

test("Coding keeps both normal and linked project indexes clean, preserving existing local exclusions", async () => {
  const { home, root, git, sessions, exclude, cleanup } = project();
  try {
    const linked = join(home, "linked");
    git(root, "worktree", "add", "-q", "-b", "other", linked);
    const trees = await Promise.all([sessions.prepare(root), sessions.prepare(linked)]);
    expect(readFileSync(exclude, "utf8")).toBe("private.txt\n/.based-worktrees/\n");
    for (const dir of [root, linked]) {
      writeFileSync(join(dir, "private.txt"), "not staged");
      expect(git(dir, "status", "--porcelain")).toBe("");
      writeFileSync(join(dir, "own.txt"), "user edit");
      git(dir, "add", "-A");
      expect(git(dir, "diff", "--cached", "--name-only")).toBe("own.txt\n");
    }
    for (const tree of trees) await sessions.cleanup(tree.cwd);
  } finally { cleanup(); }
});

test("Coding starts many sessions in one repository at once, and a failed start does not hold up the next", async () => {
  const { home, root, git, sessions, cleanup } = project();
  try {
    const linked = join(home, "linked");
    git(root, "worktree", "add", "-q", "-b", "other", linked);
    // A branch called "based" leaves no room for "based/<id>", so Git itself refuses this one.
    git(root, "branch", "based");
    await expect(sessions.prepare(root)).rejects.toThrow();
    git(root, "branch", "-D", "based");
    const trees = await Promise.all(Array.from({ length: 12 }, (_, i) => sessions.prepare(i % 2 ? linked : root)));
    expect(new Set(trees.map((t) => t.cwd)).size).toBe(12);
  } finally { cleanup(); }
});

test("Coding never follows an exclude symlink or overrides a project's explicit inclusion", async () => {
  const { root, git, sessions, exclude, cleanup } = project();
  try {
    const main = join(root, "main");
    unlinkSync(exclude);
    symlinkSync(main, exclude);
    await expect(sessions.prepare(root)).rejects.toThrow();
    expect(readFileSync(main, "utf8")).toBe("main");
    unlinkSync(exclude);
    writeFileSync(join(root, ".gitignore"), "!/.based-worktrees/\n");
    await expect(sessions.prepare(root)).rejects.toThrow();
    expect(existsSync(exclude)).toBe(false);
    expect(git(root, "worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
  } finally { cleanup(); }
});

test("Coding refuses to hide unrelated files in an occupied worktree directory", async () => {
  const { root, git, sessions, exclude, cleanup } = project();
  try {
    mkdirSync(join(root, ".based-worktrees"));
    writeFileSync(join(root, ".based-worktrees", "draft"), "user edit");
    await expect(sessions.prepare(root)).rejects.toThrow();
    expect(readFileSync(exclude, "utf8")).toBe("private.txt");
    expect(git(root, "status", "--porcelain", "--untracked-files=all")).toContain(".based-worktrees/draft");
  } finally { cleanup(); }
});
