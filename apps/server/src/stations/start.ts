// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { privateConfig, stationConfig } from "./config.js";
import { StationHost } from "./host.js";
import { companion } from "./transport.js";

async function start() {
  const [, , file, flag] = process.argv;
  if (!file) throw new Error("Missing station file.");
  const path = resolve(file);
  if (flag === "--init") {
    const token = randomBytes(32).toString("base64url");
    const config = { token, directory: join(dirname(path), "station-data"), grants: [{ id: "chat", origins: [] }] };
    const target = { id: "local", name: "This computer", token, url: "http://127.0.0.1:9634", agents: ["chat"] };
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, JSON.stringify(config, null, 2), { mode: 0o600, flag: "wx" });
    await writeFile(path + ".registry", JSON.stringify([target], null, 2), { mode: 0o600, flag: "wx" });
    console.log("Created private station and registry files. Review permissions before starting.");
    return;
  }
  const config = await privateConfig(path, stationConfig);
  await mkdir(config.directory, { recursive: true, mode: 0o700 });
  const host = new StationHost(config);
  const server = companion(config, host);
  const timer = setInterval(() => void host.browsers.close(undefined, true), 60000);
  timer.unref();
  const close = async () => {
    clearInterval(timer);
    server.close();
    server.closeAllConnections();
    await host.close();
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  server.listen(config.port, "127.0.0.1", () => console.log("Based station listening on loopback port", config.port));
}
start().catch(() => { console.error("Check the station configuration, permissions and paths. Use station <file> --init for new files."); process.exitCode = 1; });
