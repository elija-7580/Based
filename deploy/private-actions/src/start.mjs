// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { policy, privateText } from "./policy.mjs";
import { servers } from "./server.mjs";
import { openState, token } from "./state.mjs";

async function main([command,file,ownerOrigin]) {
  if (!file || !isAbsolute(file) || !process.getuid?.()) throw new Error();
  process.umask(0o077);
  if (command === "init") {
    const c = policy.parse({ ownerOrigin, requestToken: token(), actions: [] });
    const save = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await save(file, c);
    await save(file + ".bridge", { port: c.agentPort, token: c.requestToken, ownerOrigin, clients: [] });
    return;
  }
  const config = policy.parse(JSON.parse(await privateText(file)));
  if (process.env.BASED_PUBLIC_URL) {
    const based = new URL(process.env.BASED_PUBLIC_URL).origin;
    if (based === config.ownerOrigin || based === config.vault?.origin) throw new Error();
  }
  const directory = process.env.PRIVATE_ACTIONS_STATE || file + ".state";
  if (!isAbsolute(directory)) throw new Error();
  const state = openState(directory);
  if (command === "pair" || command === "reset-owner") {
    state.pair(command === "reset-owner", code => {
      writeFileSync(join(directory,"pairing-code"), code + "\n", { mode: 0o600, flag: "wx" });
    });
    state.close();
    return;
  }
  if (command !== "serve") throw new Error();
  state.audit("started");
  const { agent, owner } = servers(config, state);
  agent.once("error", fail).listen(config.agentPort, "127.0.0.1");
  owner.once("error", fail).listen(config.approvalPort, process.env.PRIVATE_ACTIONS_COMPOSE === "1" ? "0.0.0.0" : "127.0.0.1");
}
function fail() {
  console.error("Private actions unavailable. Check account, policy, state directory, enrollment and ports.");
  process.exit(1);
}
main(process.argv.slice(2)).catch(fail);
