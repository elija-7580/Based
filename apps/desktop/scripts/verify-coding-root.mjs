#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// From apps/desktop, run node scripts/build-sidecar.mjs --preview && node scripts/verify-coding-root.mjs.
// Uses the local Node executable and a disposable home. No installed app or user configuration is needed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { lstatSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const bundle = fileURLToPath(new URL("../.cache/preview-sidecar/based-server.cjs", import.meta.url));
const home = realpathSync(mkdtempSync(join(tmpdir(), "based-default-projects-")));
const token = "synthetic-coding-owner";
const origin = "tauri://localhost";
const child = spawn(process.execPath, [bundle, "desktop"], {
  cwd: home, stdio: ["pipe", "pipe", "inherit"],
  env: {
    HOME: home, TMPDIR: home, SHELL: "/bin/sh",
    BASED_ACTION: "local", BASED_CHANNEL: "preview", BASED_APP_ORIGIN: origin,
    BASED_DB: join(home, "server.sqlite"), BASED_TOKEN: token, BASED_PORT: "0", BASED_LOG_LEVEL: "error",
  },
});
child.stdin.on("error", () => {});
const deadline = setTimeout(() => child.kill("SIGTERM"), 30_000);
try {
  let url;
  for await (const line of createInterface({ input: child.stdout })) {
    if (!line.startsWith("BASED_LOCAL_READY ")) continue;
    url = JSON.parse(line.slice("BASED_LOCAL_READY ".length)).url;
    break;
  }
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const api = async (route, change) => {
    const response = await fetch(url + "/coding/" + route, {
      method: change ? "POST" : "GET",
      headers: { Origin: origin, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: change && JSON.stringify(change), redirect: "error", signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const { projectFolder, projectFolderLabel } = await api("accounts");
  assert.equal(projectFolderLabel, "~/Based Projects");
  assert.equal(projectFolder, join(home, "Based Projects"));
  const projects = lstatSync(projectFolder);
  assert.ok(projects.isDirectory());
  assert.equal(projects.mode & 0o777, 0o700);
  assert.ok((await api("hosts")).hosts.every(h => h.enabled === false && !h.agents.length));
  await api("accounts", { action: "rename", id: "codex", name: "Example" });
  assert.ok((await api("accounts")).accounts.some(a => a.id === "codex" && a.name === "Example"));
  console.log("Verified default desktop project folder and account settings without a configured coding root.");
} finally {
  clearTimeout(deadline);
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.stdin.end();
    child.kill("SIGTERM");
    await exited;
  }
  rmSync(home, { recursive: true, force: true });
}
