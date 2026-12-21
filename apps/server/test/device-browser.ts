// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AgentStore, ScriptedEngine } from "@based/brain";
import { startApp } from "./helpers.js";

const app = await startApp({
  allowedOrigin: process.argv[2], agentDeviceID: "macbook", mail: false, scheduleEvery: 500,
  agentEngine: () => () => new ScriptedEngine({ script: [{ text: "Finished locally" }] }),
});
process.once("SIGTERM", () => { void app.close().finally(() => process.exit()); });
new AgentStore(app.sync.store, () => Date.now() - 3600_000, "office-pc").announceDevice();
process.send?.(app.url);
