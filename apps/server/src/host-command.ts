// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das Kommando eines anderen Programms auf diesem Rechner aufrufen (T3 Code, Orca; 28.12.2026).
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { which } from "@based/brain/acp-node";
import type { RuntimeAccounts } from "./runtime-accounts.js";

/** Nur was ein Kommando braucht. Token und Schlüssel von Based gehen nicht mit. */
const ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TZ", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "NODE_EXTRA_CA_CERTS"];
const MAX_BYTES = 8 << 20;

/** Auf dem PATH, sonst an einem der Orte, an die das Programm es legt. */
export async function findCommand(profiles: RuntimeAccounts, name: string, places: string[]): Promise<string | undefined> {
  return await which(name, profiles.host.env) ?? places.find((p) => existsSync(p));
}

export function runCommand(profiles: RuntimeAccounts, command: string, args: string[], o: { input?: string; timeoutMs: number; keep: string[] }): Promise<{ failed: boolean; stdout: string; stderr: string }> {
  const { env, home } = profiles.host;
  const own = Object.fromEntries([...ENV, ...o.keep].flatMap((k) => env[k] === undefined ? [] : [[k, env[k]]]));
  return new Promise((resolve) => {
    const child = execFile(command, args, { cwd: home, env: { ...own, HOME: home, NO_COLOR: "1" }, timeout: o.timeoutMs, maxBuffer: MAX_BYTES, encoding: "utf8" },
      (e, stdout, stderr) => resolve({ failed: !!e, stdout, stderr }));
    child.stdin?.on("error", () => undefined).end(o.input ?? "");
  });
}

/** Was das Programm sagt, als eine Zeile für den Nutzer. */
export const oneLine = (said: string) => said.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, 300);
