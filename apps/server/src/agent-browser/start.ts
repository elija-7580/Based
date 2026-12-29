// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Start des Browser-Dienstes im eigenen Container (`target: browser` in deploy/Dockerfile).
import { BrowserDesk } from "./desk.js";
import { findChromium, launchChromium } from "./chromium.js";
import { serveDesk } from "./remote.js";

async function start() {
  const directory = process.env.BASED_BROWSER_DATA ?? "/browser-data", socket = process.env.BASED_BROWSER_SOCKET ?? "/browser-socket/browser.sock";
  const executable = findChromium(process.env);
  if (!executable) throw new Error("No Chromium found. Set BASED_BROWSER_EXECUTABLE.");
  // Dockers Standardprofil verbietet Chromium die eigenen Namensräume. Hier trennt der Container: ohne Daten des Servers,
  // ohne Rechte, schreibgeschützt (deploy/docker-compose.yml). Außerhalb davon bleibt die Sandbox an.
  const sandbox = process.env.BASED_BROWSER_CONTAINED !== "1";
  const desk = new BrowserDesk({ directory, launch: () => launchChromium(executable, directory, { sandbox }) });
  const server = await serveDesk(desk, socket);
  const stop = () => { server.close(); void desk.close().finally(() => process.exit(0)); };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  console.log("Based agent browser ready.");
}
start().catch((e: unknown) => { console.error(e instanceof Error ? e.message : "The browser service could not start."); process.exitCode = 1; });
