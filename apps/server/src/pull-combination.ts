// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./worktree-directory.js";

export interface PullInput {
  repository: string;
  number: number;
  target: string;
  base: string;
  head: string;
}
export interface Combination {
  inputs: PullInput[];
  status: "passed" | "failed" | "conflict" | "unchecked" | "stale" | "aborted";
  files?: string[];
  conflictingPull?: number;
  tree?: string;
}

const sha = /^[a-f0-9]{40}$/;
function valid(rows: readonly PullInput[]) {
  const first = rows[0];
  return first && rows.length >= 2 && rows.length <= 16 && !!first.target && !!first.repository &&
    new Set(rows.map(r => r.number)).size === rows.length &&
    rows.every(r => r.repository === first.repository && r.target === first.target && r.base === first.base
      && sha.test(r.head) && sha.test(r.base) && Number.isSafeInteger(r.number) && r.number > 0);
}

/** A check belongs to one ordered set. Any PR change invalidates even a formerly clean combination. */
export function sameCombination(a: readonly PullInput[], b: readonly PullInput[]) {
  return !!valid(a) && !!valid(b) && a.length === b.length && a.every((r, i) => {
    const current = b[i]!;
    return r.repository === current.repository && r.base === current.base && r.target === current.target
      && r.number === current.number && r.head === current.head;
  });
}

interface Review {
  /** Already authorized local project root. Only commits available in this repository can be combined. */
  root: string;
  read: () => Promise<readonly PullInput[]>;
  signal: AbortSignal;
  /** A trusted runner supplied by the project. Never derive a shell command from a PR or its files. */
  check?: (folder: string, signal: AbortSignal) => Promise<"passed" | "failed" | "unchecked">;
}

/** No pushes, updates to project refs, checkouts in the user's tree, or implicit execution of repository code. */
export async function reviewCombination({ root, read, check, signal }: Review): Promise<Combination> {
  const inputs = (await read()).map(row => ({ ...row }));
  if (!valid(inputs)) throw new Error("Choose 2–16 distinct pull requests for one repository, target and base.");
  const finish = async (result: Omit<Combination, "inputs">): Promise<Combination> => {
    if (signal.aborted) return { inputs, status: "aborted" };
    const matches = sameCombination(inputs, await read());
    return { inputs, ...result, status: signal.aborted ? "aborted" : matches ? result.status : "stale" };
  };
  if (signal.aborted) return { inputs, status: "aborted" };
  const path = await realpath(root);
  if ((await git(path, ["rev-parse", "--show-toplevel"])).trimEnd() !== path) throw new Error("Choose the repository root.");
  const temp = await mkdtemp(join(tmpdir(), "based-combine-"));
  const folder = join(temp, "review");
  try {
    await git(temp, ["clone", "--local", "--no-hardlinks", "--no-checkout", "--no-tags", "--", path, folder]);
    await git(folder, ["remote", "remove", "origin"]);
    for (const id of [inputs[0]!.base, ...inputs.map(i => i.head)]) {
      if ((await git(folder, ["rev-parse", "--verify", id + "^{commit}"])).trim() !== id) throw new Error("Commit unavailable.");
    }
    await git(folder, ["checkout", "--detach", inputs[0]!.base]);
    for (const input of inputs) {
      if (signal.aborted) return { inputs, status: "aborted" };
      try {
        await git(folder, ["-c", "user.name=Based Review", "-c", "user.email=review@localhost",
          "merge", "--no-ff", "--no-edit", "--no-verify", "--no-gpg-sign", input.head]);
      } catch {
        const files = (await git(folder, ["diff", "--name-only", "--diff-filter=U", "-z"])).split("\0").filter(Boolean);
        if (!files.length) return await finish({ status: "unchecked" });
        return await finish({ status: "conflict", conflictingPull: input.number, files });
      }
    }
    const tree = (await git(folder, ["rev-parse", "HEAD^{tree}"])).trim();
    if (signal.aborted) return { inputs, status: "aborted" };
    if (!sameCombination(inputs, await read())) return { inputs, status: "stale", tree };
    const outcome = await check?.(folder, signal);
    const status = outcome === "passed" || outcome === "failed" ? outcome : "unchecked";
    return await finish({ status, tree });
  } catch {
    return { inputs, status: signal.aborted ? "aborted" : "unchecked" };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
