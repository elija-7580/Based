// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { execFile } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { CodingError } from "@based/brain";

const run = promisify(execFile);
const conflict = (message: string) => new CodingError(message, 409);
const folder = ".based-worktrees";
const rule = "/" + folder + "/";

export async function git(cwd: string, args: string[], extra: Record<string, string> = {}) {
  const flags = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "submodule.recurse=false", "-c", "gc.auto=0"];
  try {
    const { stdout } = await run("git", [...flags, ...args], { cwd, timeout: 30000, maxBuffer: 16 * 1024 * 1024,
      env: { PATH: process.env.PATH, LANG: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", ...extra } });
    return stdout;
  } catch (e) {
    const failure = e as { code?: number; stdout?: string };
    if (args[0] === "check-ignore" && failure.code === 1) return failure.stdout ?? "";
    throw conflict("Git could not finish. Check the repository, locks and change size. No forced cleanup was attempted.");
  }
}

// A linked worktree shares this file with its primary checkout. Keep the read and
// append together so concurrent starts on this server cannot add duplicate lines.
function appendRule(file: string) {
  const fd = openSync(file, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw conflict("Check the local Git exclude file.");
    const before = readFileSync(fd, "utf8");
    if (before.split(/\r?\n/).includes(rule)) return;
    writeFileSync(fd, (before && !before.endsWith("\n") ? "\n" : "") + rule + "\n");
  } finally { closeSync(fd); }
}

/** Protect ordinary git status and git add -A before either Git or Herdr creates a nested checkout. */
export async function worktreeDirectory(root: string) {
  if ((await lstat(join(root, ".git"))).isSymbolicLink() || (await git(root, ["rev-parse", "--show-toplevel"])).trimEnd() !== root)
    throw conflict("Select the project root for a separate worktree.");
  const parent = join(root, folder);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  if (!(await lstat(parent)).isDirectory() || await realpath(parent) !== parent) throw conflict("Use a local worktree directory.");
  if (await git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", folder]))
    throw conflict("The worktree folder contains project files. Check them before creating a worktree.");
  const ignored = async () => {
    const match = await git(root, ["check-ignore", "--verbose", "--no-index", "--", folder]);
    // Verbose check-ignore also reports negative patterns, which take precedence over a local exclusion.
    if (/:[0-9]+:!/.test(match)) throw conflict("The project explicitly includes the worktree folder. Check its ignore rules.");
    return !!match;
  };
  if (!await ignored()) {
    const common = (await git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trimEnd();
    const info = join(common, "info");
    if (await realpath(common) !== common) throw conflict("Check the local Git directory.");
    await mkdir(info, { recursive: true });
    if (await realpath(info) !== info) throw conflict("Check the local Git info directory.");
    appendRule(join(info, "exclude"));
    // A project .gitignore takes priority over info/exclude. Never edit it.
    if (!await ignored()) throw conflict("The project explicitly includes the worktree folder. Check its ignore rules.");
  }
  return parent;
}
