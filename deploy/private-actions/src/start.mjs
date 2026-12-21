// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { writeFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { policy, privateText } from "./policy.mjs";
import { servers, token } from "./server.mjs";

async function main([command,file,ownerOrigin]) {
  if (!file || !isAbsolute(file) || !process.getuid?.()) throw new Error();
  if (command === "init") {
    const c = policy.parse({ ownerOrigin, requestToken: token(), ownerToken: token(), actions: [] });
    const save = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await save(file, c);
    await save(file + ".bridge", { port: c.agentPort, token: c.requestToken, ownerOrigin, clients: [] });
    return;
  }
  if (command !== "serve") throw new Error();
  const config = policy.parse(JSON.parse(await privateText(file)));
  if (process.env.BASED_PUBLIC_URL) {
    const based = new URL(process.env.BASED_PUBLIC_URL).origin;
    if (based === config.ownerOrigin || based === config.vault?.origin) throw new Error();
  }
  const { agent, owner } = servers(config);
  agent.once("error", fail).listen(config.agentPort, "127.0.0.1");
  owner.once("error", fail).listen(config.approvalPort, process.env.PRIVATE_ACTIONS_COMPOSE === "1" ? "0.0.0.0" : "127.0.0.1");
}
function fail() {
  console.error("Private actions unavailable. Check non-root account, private config, permissions and ports.");
  process.exit(1);
}
main(process.argv.slice(2)).catch(fail);
