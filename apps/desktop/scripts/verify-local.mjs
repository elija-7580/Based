#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Run against an extracted portable folder or a finished Mac .app. No ambient credentials, external calls or live data.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const target = resolve(process.argv[2] ?? ".");
const mac = target.endsWith(".app");
const root = join(target, mac ? "Contents/Resources" : "server");
const home = mkdtempSync(join(tmpdir(), "based-verify-local-"));
const db = join(home, "server.sqlite");
const folder = join(home, "Example");
const token = "local-smoke-owner-synthetic";
const origin = mac ? "tauri://localhost" : "http://127.0.0.1:47824";
const env = { HOME: home, SHELL: "/bin/sh", BASED_APP_ORIGIN: origin, BASED_ACTION: "local", BASED_TOKEN: token,
  BASED_CHANNEL: mac ? "preview" : "portable", BASED_CLOUD_ROOTS: JSON.stringify([{ path: folder, provider: "google" }]),
  BASED_PORT: "0", BASED_DB: db, BASED_LOG_LEVEL: "error" };
let child;
try {
  mkdirSync(folder);
  const projects = join(home, "Local projects");
  mkdirSync(projects);
  writeFileSync(join(folder, "sample.txt"), "synthetic");
  // Unused API credentials and a closed local model endpoint only exercise configuration.
  writeFileSync(join(home, ".based-server.env"), [
    "BASED_CODING_ROOT=" + JSON.stringify(projects),
    "BASED_PROJECT_MODEL=ollama/smoke", "BASED_OLLAMA_URL=http://127.0.0.1:9",
    "BASED_GITHUB_PROJECTS='{\"owner/repo\":\"example-project\"}'",
    "BASED_GITHUB_TOKEN=synthetic-smoke-token", "BASED_GITHUB_WEBHOOK_SECRET=synthetic-smoke-secret",
    "BASED_TAILNET=1", "BASED_TOKEN=invalid",
  ].join("\n"), { mode: 0o600 });
  if (!mac) {
    const { serverEnvironment } = await import(pathToFileURL(join(target, "runtime.mjs")));
    const host = serverEnvironment({ BASED_PROJECT_MODEL: "ollama/smoke", BASED_TAILNET: "1", BASED_GITHUB_PROJECTS: "{}" }, token);
    assert.equal(host.BASED_PROJECT_MODEL, "ollama/smoke");
    assert.equal(host.BASED_GITHUB_PROJECTS, "{}");
    assert.equal(host.BASED_TAILNET, undefined);
  }
  child = spawn(mac ? join(root, "node/bin/node") : process.execPath, [join(root, "based-server.cjs"), "desktop"], {
    env, cwd: home, stdio: ["pipe", "pipe", "inherit"],
  });
  child.stdin.on("error", () => {});
  const timeout = setTimeout(() => child.kill("SIGTERM"), 30000);
  const lines = createInterface({ input: child.stdout });
  let url;
  for await (const line of lines) {
    if (!line.startsWith("BASED_LOCAL_READY ")) continue;
    const ready = JSON.parse(line.slice("BASED_LOCAL_READY ".length));
    assert.equal(ready.tailnet, undefined);
    url = ready.url;
    break;
  }
  clearTimeout(timeout);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const api = async (route, auth, body, status = 200) => {
    const headers = { Origin: origin, "Content-Type": "application/json" };
    if (auth) headers.Authorization = "Bearer " + auth;
    const response = await fetch(url + route, {
      method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status, route + " returned HTTP " + response.status);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
    return response.json();
  };
  // Finder gets its project folder from the private settings file. The default home overlaps agent profiles.
  const renamed = await api("/coding/accounts", token, { action: "rename", id: "codex", name: "Example" });
  assert.equal(renamed.name, "Example");
  assert.ok((await api("/coding/accounts", token)).accounts.some(a => a.id === "codex" && a.name === "Example"));
  const { ticket } = await api("/pairing/start", token, { name: "Test browser" }, 201);
  const { receipt, code } = await api("/pairing/claim", null, { ticket });
  await api("/pairing/redeem", null, { receipt }, 202);
  await api("/pairing/approve", token, { ticket, code });
  const paired = await api("/pairing/redeem", null, { receipt }, 201);
  assert.match(paired.token, /^bdo_/);
  for (const auth of [token, paired.token]) {
    const background = await api("/agents/v1/background", auth);
    assert.equal(background.enabled, true);
    assert.match(background.model, /smoke/);
    assert.equal(background.github.pullEnabled, true);
    assert.equal(background.github.webhookEnabled, true);
    assert.doesNotMatch(JSON.stringify(background), /synthetic-smoke/);
    const triage = await api("/agents/v1/capture-triage", auth);
    assert.equal(triage.available, true);
    assert.equal(triage.enabled, false);
    assert.equal(triage.model, background.model);
    const { roots } = await api("/cloud/v1/roots", auth);
    assert.equal(roots[0].name, "Example");
    assert.equal((await api("/cloud/v1/list?root=" + roots[0].id, auth)).entries[0].name, "sample.txt");
    assert.deepEqual((await api("/mail/v1/accounts", auth)).accounts, []);
  }
  const rules = "/agents/v1/capture-filing";
  const triage = "/agents/v1/capture-triage";
  const { model } = await api(triage, token);
  const { roots } = await api("/cloud/v1/roots", token);
  const request = { action: "add", category: "Invoice", root: roots[0].id, confirmed: true };
  await api(rules, token, request, 409);
  await api(triage, token, { enabled: true, model });
  await api(rules, paired.token, request, 403);
  assert.equal((await api(rules, token, request)).rules.length, 1);
  await api(triage, token, { enabled: false });
  assert.equal((await api(rules, token)).rules.length, 0);
  for (const route of ["/agents/v1/background", "/agents/v1/capture-triage", "/cloud/v1/roots"]) {
    await api(route, null, undefined, 401);
  }
  console.log("Verified local settings, GitHub readiness, optional triage, folders and Mail for owner and paired device.");
} finally {
  if (child && child.exitCode === null && child.pid) {
    const stopped = once(child, "exit");
    child.stdin.end();
    child.kill("SIGTERM");
    await stopped;
  }
  rmSync(home, { force: true, recursive: true });
}
