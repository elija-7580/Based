// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Übertragung zum Server gehört zur laufenden App: Endet die App, endet auch sie, und die nächste App sieht, ob noch
// eine läuft. Ab der Übergabe (BASED_STARTED) braucht der Server den Mac nicht mehr.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { UpdateProblem } from "./config.mjs";

const PARENT_MS = 1000;
const MAX_MS = 40 * 60_000; // länger als Laden und Übertragen zusammen dauern dürfen
const fileOf = (home) => join(home, ".config", "based", ".server-update-sending");

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

export function isSending(home) {
  let text;
  try { text = readFileSync(fileOf(home), "utf8"); } catch { return false; }
  const [pid, at] = text.trim().split(" ").map(Number);
  const age = Date.now() - at;
  return Number.isSafeInteger(pid) && pid > 1 && age >= 0 && age < MAX_MS && alive(pid);
}

/** Führt `work(signal)` als einzige Übertragung aus. Das Signal kommt, sobald die App nicht mehr der Elternprozess ist. */
export async function whileAppRuns(work, { home, parent = () => process.ppid, parentMs = PARENT_MS }) {
  const file = fileOf(home);
  if (isSending(home)) throw new UpdateProblem("busy");
  mkdirSync(dirname(file), { recursive: true });
  rmSync(file, { force: true });
  try {
    writeFileSync(file, `${process.pid} ${Date.now()}\n`, { flag: "wx", mode: 0o600 });
  } catch (e) {
    throw new UpdateProblem(e.code === "EEXIST" ? "busy" : "failed");
  }
  const app = parent(), stop = new AbortController();
  const timer = setInterval(() => { if (parent() !== app) stop.abort(); }, parentMs);
  try {
    return await work(stop.signal);
  } finally {
    clearInterval(timer);
    rmSync(file, { force: true });
  }
}
