// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CodingSessions } from "@based/brain";
import { expect, it } from "vitest";
import { post, startApp } from "./helpers.js";

it("limits device sign-in to owners, never overwrites a login and rejects unexpected issuer URLs", async () => {
  const home = mkdtempSync(join(tmpdir(), "based-device-"));
  const path = join(home, "codex");
  const coding = new CodingSessions({
    agents: () => [{ id: "codex", name: "Codex", enabled: true, command: path, args: [], env: {}, icon: "", note: "" }],
    roots: [home], connect: async () => { throw new Error("No chat expected"); },
  });
  const app = await startApp({ coding, codingHost: { home, env: { PATH: home + ":" + dirname(process.execPath), HOME: home }, approvedEnv: {} } });
  const url = app.url + "/coding/chatgpt/login";
  try {
    expect((await post(url, { action: "start" }, {})).status).toBe(401);
    expect((await post(url, { action: "other" })).status).toBe(400);
    expect((await post(url, { action: "cancel", ticket: "unknown" })).status).toBe(404);
    writeFileSync(path, "#!/bin/sh\necho 'Logged in using ChatGPT'\n");
    chmodSync(path, 0o755);
    expect((await post(url, { action: "start" })).status).toBe(409);
    writeFileSync(path, `#!/usr/bin/env node
      if (process.argv[2] === "login") { console.error("Not logged in"); process.exit(1); }
      if (process.argv[2] !== "app-server") { console.log("codex-cli 0.179.0"); process.exit(0); }
      require("node:readline").createInterface({ input:process.stdin }).on("line", line => {
        const {id} = JSON.parse(line);
        if (id) console.log(JSON.stringify({id, result: id === 3 ? {
          type:"chatgptDeviceCode", loginId:"private", userCode:"TEST-ONLY",
          verificationUrl:"https://example.invalid/codex/device"
        } : {account:null}}));
      });
    `);
    const response = await post(url, { action: "start" });
    expect(response.status).toBe(502);
    expect(response.body).toEqual({ error: "Could not start device sign-in" });
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
