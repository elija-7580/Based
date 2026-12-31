// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Echter Server auf einer Datei für apps/web/e2e/two-devices.spec.ts: Postfach im Speicher, Agenten mit festem Skript.
// Aufruf: acceptance-server.ts <origin> <db> <port> <backups>
import { ScriptedEngine } from "@based/brain";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { FakeMailTransport } from "../src/mail/index.js";
import { TOKEN } from "./helpers.js";
import { ME } from "./mail-helpers.js";

const [origin, db, port, backups] = process.argv.slice(2) as [string, string, string, string];
const transport = new FakeMailTransport();
transport.mailbox(ME);
const app = createApp({
  token: TOKEN, log: silentLogger, allowedOrigin: origin, db, backupDir: backups, mail: { transport }, scheduleEvery: 300,
  agentEngine: () => () => new ScriptedEngine({ script: [{ text: "Finished on the server" }] }),
});
process.once("SIGTERM", () => { void app.close().finally(() => process.exit()); });
const address = await app.listen(Number(port), "127.0.0.1");
process.send?.(address.port);
