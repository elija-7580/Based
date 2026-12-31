// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "e2e-chatgpt-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const FAKE = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));

function tone() {
  const n = 16000, b = Buffer.alloc(44 + n);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(18 * Math.sin(i * Math.PI * 440 / 4000));
  return b.toString("base64");
}


let serverURL = "";
async function mcp(name: string, args: Record<string, unknown> = {}, token = TOKEN): Promise<string> {
  const r = await fetch(`${serverURL}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name, args } } }),
  });
  const j = (await r.json()) as { result?: { content: { text: string }[] }; error?: { message: string } };
  if (!j.result) throw new Error(j.error?.message ?? `MCP ${r.status}`);
  return j.result.content.map((c) => c.text).join("\n");
}

for (const interrupted of [false, true]) test("Offline-Ideen überstehen den Neustart mit einer Ablage pro Original · " + (interrupted ? "Abbruch" : "Bestätigung"), async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(100_000);
  const port = webPort + (interrupted ? 26_300 : 26_000) + (browserName === "webkit" ? 100 : 0) + test.info().parallelIndex;
  serverURL = "http://127.0.0.1:" + port;
  const dir = mkdtempSync(join(tmpdir(), "based-ideas-"));
  const profile = join(dir, "profile");
  const agents = join(dir, "agents.json");
  const model = join(dir, "model");
  const bin = join(dir, "whisper-cli");
  writeFileSync(join(dir, "codex"), "#!/bin/sh\nif [ \"$1\" = login ]; then echo 'Logged in using ChatGPT' >&2; exit 0; fi\necho 'codex-cli 0.58.0'\n", { mode: 0o700 });
  writeFileSync(agents, JSON.stringify(["codex", "claude", "gemini", "opencode"].map(id =>
    id === "codex" ? { id, command: process.execPath, args: [FAKE] } : { id, enabled: false })));
  writeFileSync(model, "test");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const arg = flag => process.argv[process.argv.indexOf(flag) + 1];
const audio = fs.readFileSync(arg("-f"));
if (audio.readUInt32LE(24) !== 16000 || audio.length < 32000) process.exit(1);
fs.writeFileSync(arg("-of") + ".json", JSON.stringify({ transcription: [
  { text: "Kundeninterviews planen", offsets: { from: 0, to: 1500 } }
] }));`, { mode: 0o700 });
  let child: ChildProcess | undefined;
  async function start() {
    child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(dir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1",
      "--public-url", baseURL!, "--coding-root", dir, "--coding-agents", agents], {
      cwd: serverDir, env: { HOME: dir, PATH: dir + ":" + process.env.PATH, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning",
        BASED_WHISPER_BIN: bin, BASED_WHISPER_MODEL: model }, stdio: ["ignore", "ignore", "inherit"],
    });
    await expect.poll(async () => fetch(serverURL + "/health").then(r => r.ok).catch(() => false), { timeout: 25_000 }).toBe(true);
  }
  function stop() {
    const server = child;
    if (!server || server.exitCode !== null || server.signalCode) return;
    return new Promise<void>(resolve => { server.once("exit", () => resolve()); server.kill(); });
  }
  const open = () => playwright[browserName].launchPersistentContext(profile, { baseURL: baseURL! });
  let context = await open();
  try {
    await start();
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
    await page.getByLabel("Server URL").fill(serverURL);
    await page.getByLabel("Token").fill(TOKEN);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
    const target = async (title: string) => /id: ([0-9A-Fa-f-]{36})/.exec(await mcp("create_page", { title }))![1]!;
    const parentID = await target("Textideen"), voiceParentID = await target("Sprachideen");
    const rule = await fetch(serverURL + "/agents/v1/capture-ideas", {
      method: "POST", headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true, parentID, voiceParentID }),
    });
    expect(rule.ok).toBe(true);
    await stop();

    const ids: string[] = [];
    for (const voice of [true, false]) {
      const panel = await context.newPage();
      await panel.setViewportSize({ width: 660, height: 180 });
      await panel.goto("/?window=page&capture=idea");
      const field = panel.getByRole("textbox", { name: "Idea", exact: true });
      await expect(field).toBeFocused();
      if (!voice) {
        await field.fill("Prototyp im Laden testen");
        await panel.reload();
        await expect(field).toHaveValue("Prototyp im Laden testen");
      }
      await panel.evaluate(({ voice, base64, interrupted }) => {
        Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [] }) } });
        Object.defineProperty(window, "MediaRecorder", { value: class extends EventTarget {
          static isTypeSupported() { return false; }
          state = "inactive";
          mimeType = "audio/wav";
          ondataavailable?: (e: { data: Blob }) => void;
          start() { this.state = "recording"; }
          pause() { this.state = "paused"; }
          resume() { this.state = "recording"; }
          stop() {
            this.state = "inactive";
            this.ondataavailable?.({ data: new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type: this.mimeType }) });
            this.dispatchEvent(new Event("stop"));
          }
        } });
        const api = (globalThis as unknown as { __based: { client: { agents(a: { op: string; item: { id: string } }): Promise<unknown> } } }).__based.client;
        const call = api.agents.bind(api);
        let drop = voice;
        api.agents = async a => {
          if (a.op === "saveCapture") {
            localStorage.setItem("test-last-id", a.item.id);
            if (interrupted && !voice) throw new Error("Writer unavailable");
          }
          const result = await call(a);
          if (a.op === "saveCapture") {
            if (drop) { drop = false; throw new Error("Lost acknowledgement"); }
          }
          return result;
        };
        // Keep the window open to inspect the local receipt.
        window.close = () => undefined;
      }, { voice, base64: tone(), interrupted });
      if (voice) {
        await panel.getByRole("button", { name: "Record" }).click();
        await panel.getByRole("button", { name: "Pause", exact: true }).click();
        await panel.getByRole("button", { name: "Resume" }).click();
        await panel.getByRole("button", { name: "Stop", exact: true }).click();
        await expect(panel.getByRole("alert")).toContainText("Not confirmed as saved");
        if (!interrupted) await panel.getByRole("button", { name: "Save again" }).click();
      } else await field.press("Enter");
      if (interrupted) {
        await expect(panel.getByRole("alert")).toContainText("Not confirmed as saved");
        if (!voice) await expect(field).toBeDisabled();
      } else await expect(panel.getByRole("status").filter({ hasText: "Saved on this device. Find" })).toBeVisible();
      ids.unshift(await panel.evaluate(() => localStorage.getItem("test-last-id")!));
      await panel.close();
    }
    await context.close();
    await start();
    context = await open();
    const next = context.pages()[0] ?? await context.newPage();
    await next.goto("/");
    await expect(next.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 25_000 });
    const results = new Set<string>();
    for (const [i, id] of ids.entries()) {
      const read = () => mcp("get_capture", { source: "inbox", capture_id: id });
      await expect.poll(read, { timeout: 25_000 }).toContain('"status":"filed"');
      const { idea } = JSON.parse(await read()) as { idea: { runID: string; pageID: string; stage: string } };
      expect(idea.stage).toBe(i ? "transcribed" : "synced");
      expect(await mcp("get_run", { run_id: idea.runID })).toContain(i ? "Kundeninterviews planen" : "Prototyp im Laden testen");
      results.add(idea.pageID);
    }
    expect(results.size).toBe(2);
    expect((await mcp("list_runs", { status: "Done" })).match(/Develop idea/g)).toHaveLength(2);
  } finally {
    await context.close();
    await stop();
    rmSync(dir, { force: true, recursive: true });
  }
});
