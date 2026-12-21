// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { promisify } from "node:util";
import { execFile } from "node:child_process";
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
