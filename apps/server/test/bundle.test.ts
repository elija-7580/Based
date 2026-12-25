// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Das Bündel des Docker-Images (scripts/bundle.mjs, deploy/Dockerfile): lässt sich bauen, startet, antwortet, endet
// sauber und hinterlässt den übersetzten Code für den nächsten Start.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile), script = fileURLToPath(new URL("../scripts/bundle.mjs", import.meta.url));

it("Bündel bauen, einmal starten und beenden", async () => {
  const out = join(mkdtempSync(join(tmpdir(), "based-bundle-")), "dist");
  try {
    await run(process.execPath, [script, "--out", out]);
    await run(process.execPath, [script, "--warm", "--out", out]);
    expect(existsSync(join(out, "based-server.cjs"))).toBe(true);
    const cache = join(out, "cache");
    expect(readdirSync(cache).flatMap((d) => readdirSync(join(cache, d))).length).toBeGreaterThan(0);
  } finally {
    rmSync(join(out, ".."), { recursive: true, force: true });
  }
}, 60_000);
