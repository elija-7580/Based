// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { post, startApp, TOKEN } from "./helpers.js";

it("reports local readiness without printing tokens or identifiers, and excludes MCP clients", async () => {
  const app = await startApp();
  try {
    const path = fileURLToPath(new URL("../scripts/check-personal.mjs", import.meta.url));
    const check = (token: string) => promisify(execFile)(process.execPath, [path], {
      env: { BASED_PORT: String(app.port), BASED_TOKEN: token },
    });
    const linked = await post(app.url + "/devices", { name: "Personal test phone" });
    expect(linked.status).toBe(201);
    await post(app.url + "/devices/mcp", { name: "MCP client", commands: [] });
    const { stdout } = await check(TOKEN);
    expect(JSON.parse(stdout)).toMatchObject({ googleTools: true, pairing: true, devices: { registered: 1 },
      mail: { connected: 0 }, vectors: { ready: false }, agents: { executes: false } });
    expect(stdout).not.toContain(TOKEN);
    expect(stdout).not.toContain(String(linked.body!.token));
    expect(stdout).not.toContain("Personal test phone");
    await expect(check("invalid")).rejects.toMatchObject({ code: 1, stdout: "" });
  } finally { await app.close(); }
});

it("keeps partial and failed results through the Mac status command without echoing endpoint data", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "based-status-"));
  const app = await startApp();
  const partial = await startApp({ caldav: false });
  try {
    const stub = (name: string, script: string) => writeFile(join(fixture, name), "#!/bin/bash\n" + script + "\n", { mode: 0o700 });
    const script = fileURLToPath(new URL("../../../scripts/update.sh", import.meta.url));
    const checker = fileURLToPath(new URL("../scripts/check-personal.mjs", import.meta.url));
    await Promise.all([
      writeFile(join(fixture, "docker-compose.yml"), "services: {}"),
      stub("git", "exit 0"), stub("id", "echo 0"), stub("defaults", "echo test"),
      stub("ssh", 'exec bash -c "$4"'),
      stub("curl", '[ "$MODE" != unreachable ] || exit 7; echo \'{"ok":true,"debug":"private-health-detail"}\''),
      stub("docker", `case "$*" in
        "info "*) echo "$HOME";;
        "inspect "*) if [ "$MODE" = unhealthy ]; then echo unhealthy; else echo healthy; fi;;
        *" ps -aq based") if [ "$MODE" != stopped ]; then echo fixture; fi;;
        *" port based 8787") echo 127.0.0.1:8787;;
        *" test -f /app/apps/server/scripts/check-personal.mjs") [ "$MODE" != legacy ];;
        *" node /app/apps/server/scripts/check-personal.mjs")
          exec node "$CHECKER";;
        *) exit 99;;
      esac`),
    ]);
    const run = (mode: string) => promisify(execFile)("bash", [script, "status"], {
      env: { PATH: fixture + ":" + process.env.PATH, HOME: fixture, CHECKER: checker, MODE: mode,
        BASED_UPDATE_HOST: "test.invalid", BASED_UPDATE_DIR: fixture, BASED_UPDATE_BACKUP_ROOT: fixture,
        BASED_TOKEN: mode === "invalid" ? "fake-secret-token" : TOKEN, BASED_PORT: String(mode === "partial" ? partial.port : app.port) },
    });
    const { stdout } = await run("ready");
    expect(stdout).toContain('"registered": 0');
    await expect(run("partial")).rejects.toMatchObject({ code: 2, stdout: expect.stringContaining('"calendar": null') });
    await expect(run("legacy")).rejects.toMatchObject({ code: 2, stdout: expect.stringContaining("Betriebsprüfung") });
    // A different process on the fallback port might still report a healthy response.
    await expect(run("stopped")).rejects.toMatchObject({ code: 1, stdout: expect.stringMatching(/läuft nicht[\s\S]*nicht geprüft/) });
    await expect(run("unhealthy")).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining("unhealthy") });
    await expect(run("unreachable")).rejects.toMatchObject({ code: 1 });
    expect(stdout).not.toContain("private-health-detail");
    await expect(run("invalid")).rejects.toMatchObject({
      code: 1, stdout: expect.not.stringContaining("fake-secret-token"), stderr: expect.not.stringContaining("fake-secret-token"),
    });
  } finally {
    await Promise.all([app.close(), partial.close()]);
    await rm(fixture, { recursive: true, force: true });
  }
});
