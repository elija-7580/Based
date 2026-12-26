// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodingSessions, DEFAULT_AGENTS } from "@based/brain";
import { expect, it, vi } from "vitest";
import { get, post, startApp } from "./helpers.js";

it.each(['{"private name"', '{"v":1,"accounts":[{"provider":"claude","id":"claude","original":true,"name":13}]}'])(
  "keeps the server available after damaged account metadata, preserving the original and warning without user data",
  async damaged => {
    const home = mkdtempSync(join(tmpdir(), "accounts-recovery-"));
    const root = join(home, ".based-agent-accounts"), file = join(root, "accounts.json");
    mkdirSync(root, { mode: 0o700 });
    writeFileSync(file, damaged, { mode: 0o600 });
    const output = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const start = () => startApp({
      coding: new CodingSessions({ roots: [join(home, "src")], agents: () => DEFAULT_AGENTS, connect: async () => { throw Error("not expected"); } }),
      codingHost: { home, approvedEnv: {}, env: { HOME: home, PATH: home } }, scheduleEvery: false,
    });
    try {
      const first = await start();
      try {
        expect((await get(first.url + "/coding/accounts")).body?.accounts).toMatchObject([
          { id: "claude", disconnected: true }, { id: "codex", disconnected: true },
        ]);
      } finally { await first.close(); }
      expect(existsSync(file)).toBe(false);
      const backup = readdirSync(root).find(f => f.startsWith("accounts.json.unreadable-"))!;
      expect(readFileSync(join(root, backup), "utf8")).toBe(damaged);
      const logs = JSON.stringify(output.mock.calls);
      expect(logs).toContain(backup);
      expect(logs).not.toContain("private name");
      const second = await start();
      try {
        expect((await get(second.url + "/coding/accounts")).body?.accounts).toMatchObject([{ disconnected: true }, { disconnected: true }]);
        expect((await post(second.url + "/coding/accounts", { action: "connect", id: "claude" })).status).toBe(200);
        expect(readFileSync(join(root, backup), "utf8")).toBe(damaged);
      } finally { await second.close(); }
    } finally { output.mockRestore(); rmSync(home, { recursive: true, force: true }); }
  },
);
