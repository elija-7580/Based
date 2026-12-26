// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodingSessions } from "@based/brain";
import { expect, it, vi } from "vitest";
import { get, post, startApp } from "./helpers.js";

it.each(['{"private name"', '[{"name":"incomplete","args":[],"command":"hello"}]', '[{"name":"bad","args":null}]'])(
  "starts without the damaged list of programs and preserves its contents outside the log",
  async damaged => {
    const home = mkdtempSync(join(tmpdir(), "programs-recovery-"));
    const root = join(home, ".based-agent-accounts"), file = join(root, "programs.json");
    mkdirSync(root, { mode: 0o700 });
    writeFileSync(file, damaged, { mode: 0o600 });
    const output = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const coding = new CodingSessions({ roots: [join(home, "src")], agents: () => [], connect: async () => { throw Error("not expected"); } });
      const app = await startApp({ coding, codingHost: { home, approvedEnv: {}, env: { HOME: home, PATH: home } }, scheduleEvery: false });
      try {
        expect((await get(app.url + "/coding/programs")).body?.added).toEqual([]);
        expect(coding.agents()).toEqual([]);
        expect(existsSync(file)).toBe(false);
        const backup = readdirSync(root).find(f => f.startsWith("programs.json.unreadable-"))!;
        expect(readFileSync(join(root, backup), "utf8")).toBe(damaged);
        const logs = JSON.stringify(output.mock.calls);
        expect(logs).toContain(backup);
        expect(logs).not.toContain("private name");
        writeFileSync(join(home, "fake-agent"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
        expect((await post(app.url + "/coding/programs", { action: "add", program: { name: "Test", command: "fake-agent", args: [] } })).status).toBe(200);
        expect(readFileSync(join(root, backup), "utf8")).toBe(damaged);
      } finally { await app.close(); }
    } finally { output.mockRestore(); rmSync(home, { recursive: true, force: true }); }
  },
);
