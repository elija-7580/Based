// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { it, expect, vi } from "vitest";
import { installMethod, programVersions, stableVersion } from "../src/program-versions.js";

it("reports release state from fixed public requests without exposing local details", async () => {
  const request = vi.fn(async (url: string, options: RequestInit) => {
    expect(options.credentials).toBe("omit");
    expect(options.redirect).toBe("error");
    expect(JSON.stringify(options.headers)).not.toContain("private");
    return Response.json({ tag_name: url.includes("/codex/") ? "rust-v0.101.0" : "v2.6.7" });
  });
  const result = await programVersions({}, request as unknown as typeof fetch, async id => ({
    path: "/private/" + id, version: id === "codex" ? "codex-cli 0.99.3" : id === "claude" ? "2.8.7 (Claude Code)" : "opencode v2.6.7",
  }));
  expect(request.mock.calls.map(([url]) => url)).toEqual(["anthropics/claude-code", "openai/codex", "anomalyco/opencode"]
    .map(repo => "https://api.github.com/repos/" + repo + "/releases/latest"));
  expect(result.programs.map(p => p.status)).toEqual(["newer", "available", "current"]);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(installMethod("/Applications/OpenCode.app/Contents/Resources/opencode-cli")).toBe("Update the OpenCode app");
  expect(installMethod("/opt/homebrew/Cellar/codex/1/bin/codex")).toContain("Homebrew");
  expect(installMethod("/home/user/.local/share/claude/versions/2.6.7")).toContain("claude update");
  expect(installMethod("/home/user/.codex/packages/standalone/current/bin/codex")).toContain("codex update");
});

it("distinguishes missing programs, unreadable output and offline checks", async () => {
  const result = await programVersions({}, async () => { throw new Error("private network detail"); },
    async id => id === "claude" ? undefined : { path: "/private/test", version: id === "codex" ? "private output" : "v1.2.3" });
  expect(result.programs.map(p => p.status)).toEqual(["missing", "unknown", "offline"]);
  expect(result.programs[2]?.installed).toBe("1.2.3");
  expect(JSON.stringify(result)).not.toContain("private");
  expect(stableVersion("rust-v0.4.2-beta.1")).toBeUndefined();
});
