// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentReplays } from "@based/brain";
import { initReplayDirectory, replayStorage } from "./replay.js";

// No server, workspace, provider, or agent tool registry is constructed by this entry point.
async function run([command, id, extra]: string[]) {
  const dir = process.env.BASED_REPLAY_DIR;
  if (command === "init" && !id) {
    initReplayDirectory(dir);
    return { initialized: true };
  }
  const recordings = new AgentReplays({ storage: replayStorage(dir) });
  if (command === "list" && !id) return recordings.list();
  if (command === "clear" && !id) {
    recordings.clear();
    return { cleared: true };
  }
  if (id && !extra) {
    if (command === "verify" || command === "show") {
      const result = await recordings.replay(id);
      if (command === "show") return result;
      if (result.summary.mode !== "effects") throw new Error("Only event playback is available.");
      return { verified: true, ...result.summary };
    }
    if (command === "remove") {
      recordings.remove(id);
      return { removed: id };
    }
  }
  throw new Error("Expected init, list, verify ID, show ID, remove ID or clear.");
}

run(process.argv.slice(2)).then(
  value => process.stdout.write(JSON.stringify(value) + "\n"),
  () => {
    process.stderr.write("Replay failed. Check BASED_REPLAY_DIR, key, permissions, command, trace integrity and engine version. See docs/agent-replay.md.\n");
    process.exitCode = 1;
  },
);
