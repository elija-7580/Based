// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { realpath } from "node:fs/promises";
import { which, toolVersion } from "@based/brain/acp-node";
import type { CodingHost } from "./plan-backend.js";

const catalog = [
  ["claude", "Claude Code", "anthropics/claude-code"],
  ["codex", "Codex", "openai/codex"],
  ["opencode", "OpenCode", "anomalyco/opencode"],
] as const;

export function installMethod(path: string) {
  const p = path.replaceAll("\\", "/");
  if (p.includes("/OpenCode.app/Contents/")) return "Update the OpenCode app";
  if (p.includes("/Cellar/") || p.includes("/Caskroom/")) return "Managed by Homebrew";
  if (p.includes("/.local/share/claude/versions/")) return "Claude installer · claude update";
  if (p.includes("/.codex/packages/standalone/")) return "Codex installer · codex update";
  if (p.includes("/.opencode/bin/")) return "OpenCode installer · opencode upgrade";
  if (/\/lib\/node_modules\/(?:@openai\/codex|@anthropic-ai\/claude-code|opencode-ai)\//.test(p))
    return "Use the original Node package manager";
  return "Check the original installer";
}

// Never display arbitrary command output, paths or upstream error bodies in settings.
export function stableVersion(value?: string) {
  return value?.trim().match(/^(?:(?:opencode|codex-cli) |rust-)?v?(\d{1,6}\.\d{1,6}\.\d{1,6})(?: \(Claude Code\))?$/i)?.[1];
}

function compare(installed: string, latest: string) {
  const a = installed.split(".").map(Number), b = latest.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? "available" : "newer";
  return "current";
}

async function release(repo: string, request: typeof fetch) {
  try {
    const res = await request("https://api.github.com/repos/" + repo + "/releases/latest", {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Based-version-check" },
      signal: AbortSignal.timeout(6000), redirect: "error", credentials: "omit",
    });
    if (!res.ok) { await res.body?.cancel(); return; }
    const data = await res.json() as { tag_name?: string; draft?: boolean; prerelease?: boolean };
    if (!data.draft && !data.prerelease && typeof data.tag_name === "string") return stableVersion(data.tag_name);
  } catch { /* Offline or rate limited. Local probes still have value. */ }
}

export async function programVersions(env: CodingHost["env"], request = fetch,
  probe = async (id: string) => {
    const path = await which(id, env);
    if (!path) return;
    const file = await realpath(path).catch(() => path);
    return { path: file, version: await toolVersion(path, env) };
  }) {
  // Same three public requests regardless of which programs are installed.
  const programs = await Promise.all(catalog.map(async ([id, name, repo]) => {
    const [local, latest] = await Promise.all([probe(id).catch(() => null), release(repo, request)]);
    const installed = stableVersion(local?.version);
    const status = local === undefined ? "missing" : !installed ? "unknown" : !latest ? "offline" : compare(installed, latest);
    return { name, status, installed, latest, method: local ? installMethod(local.path) : undefined };
  }));
  return { checkedAt: Date.now(), programs };
}
