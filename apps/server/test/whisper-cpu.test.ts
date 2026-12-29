// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { runWhisper } from "../src/transcribe.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture(model: string) {
  const dir = mkdtempSync(join(tmpdir(), "whisper-fallback-"));
  dirs.push(dir);
  const bin = join(dir, "whisper-cli"), log = join(dir, "calls");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs"), args = process.argv.slice(2);
const at = key => args[args.indexOf(key)+1];
fs.appendFileSync(__dirname + "/calls", JSON.stringify(args) + "\\n");
if (!args.includes("-ng") || at("-m") === "permanent") {
  fs.writeFileSync(at("-of") + ".json", "{}");
  console.error(at("-m") === "bad" ? "invalid model" : "src/ggml-backend.cpp:345: GGML_ASSERT(buffer) failed");
  process.exit(134);
}
fs.writeFileSync(at("-of") + ".json", JSON.stringify({ result: { language: at("-l") } }));
`, { mode: 0o700 });
  return { cfg: { model, bin }, calls: () => readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l) as string[]) };
}

it("retries a backend buffer abort on CPU with the same language, input and prompt and a fresh output", async () => {
  const { cfg, calls } = fixture("multi");
  const r = await runWhisper(cfg, new Uint8Array(2), { prompt: "Wien" });
  expect(r).toEqual({ result: { language: "auto" } });
  const log = calls();
  expect(log).toHaveLength(2);
  const [first, second] = [log[0]!, log[1]!];
  expect(first).not.toContain("-ng");
  expect(second).toContain("-ng");
  for (const flag of ["-f", "-m", "-l", "--prompt"]) {
    expect(first).toContain(flag);
    expect(second[second.indexOf(flag) + 1]).toBe(first[first.indexOf(flag) + 1]);
  }
  expect(second[second.indexOf("-of") + 1]).not.toBe(first[first.indexOf("-of") + 1]);
  expect(existsSync(first[first.indexOf("-f") + 1]!)).toBe(false);
});

it.each([["bad", 1], ["permanent", 2]] as const)("does not loop on %s", async (model, count) => {
  const { cfg, calls } = fixture(model);
  await expect(runWhisper(cfg, new Uint8Array(2))).rejects.toThrow("whisper failed");
  expect(calls()).toHaveLength(count);
});

it("honours cancellation before launching the decoder", async () => {
  const { cfg, calls } = fixture("multi");
  await expect(runWhisper(cfg, new Uint8Array(2), { signal: AbortSignal.abort() })).rejects.toThrow();
  expect(() => calls()).toThrow(/ENOENT/);
});
