// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Auftrag an den Server über ssh. Der Befehl ist immer derselbe Text; Ordner, Commit und Prüfsummen gehen als Datei
// in einem tar über stdin mit und werden dort noch einmal geprüft (job.sh). So setzt niemand etwas in eine Shell ein.
/* global __SERVER_UPDATE_JOB__ */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { UpdateProblem } from "./config.mjs";

export const SSH_OPTIONS = [
  "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10",
  "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=6",
  "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", "-o", "PermitLocalCommand=no",
];
const REMOTE = 'exec sh -c \'set -e; umask 077; d=$(mktemp -d /tmp/based-update-XXXXXXXXXX); trap "rm -rf $d" EXIT; tar -xf - -C "$d"; '
  + 'if [ "$(id -u)" = 0 ]; then bash "$d/job.sh" "$d"; else sudo -n bash "$d/job.sh" "$d"; fi\'';
const OUTPUT_LIMIT = 65_536;
const QUICK_MS = 60_000;
const UPLOAD_MS = 20 * 60_000;
const BLOCK = 512;

/** Im Bundle setzt build-sidecar.mjs den Text ein; aus der Quelle liegt die Datei daneben. */
const job = () => (typeof __SERVER_UPDATE_JOB__ === "string" ? __SERVER_UPDATE_JOB__ : readFileSync(new URL("./job.sh", import.meta.url), "utf8"));

/** Kleines ustar-Archiv: ohne die Zusatzdateien, die tar auf dem Mac sonst mitschickt. */
export function tarOf(files) {
  const out = [];
  for (const [name, data] of files) {
    const head = Buffer.alloc(BLOCK);
    const octal = (n, width) => n.toString(8).padStart(width - 1, "0") + "\0";
    head.write(name, 0, 100);
    head.write(octal(0o600, 8), 100);
    head.write(octal(0, 8), 108);
    head.write(octal(0, 8), 116);
    head.write(octal(data.length, 12), 124);
    head.write(octal(0, 12), 136);
    head.write("        ", 148);
    head.write("0", 156);
    head.write("ustar\0" + "00", 257);
    head.write(octal(head.reduce((a, b) => a + b, 0), 7) + " ", 148);
    out.push(head, data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  return Buffer.concat([...out, Buffer.alloc(2 * BLOCK)]);
}

export function reason(code, stderr) {
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|No .* host key is known/i.test(stderr)) return "host-key";
  // 255 meldet ssh selbst; alles andere kommt schon vom Server.
  if (code === 255) return /Permission denied \(|Too many authentication failures/i.test(stderr) ? "denied" : "unreachable";
  if (/No space left on device/i.test(stderr)) return "space";
  if (/^sudo:/m.test(stderr)) return "needs-root";
  return "failed";
}

/** `signal` beendet ssh: Dann fehlt dem Archiv auf dem Server das Ende, und dort beginnt nichts.
 * @returns {Promise<{ state?: object, started?: true }>} */
export function runJob(target, lines, files = [], env = process.env, signal = undefined) {
  const body = tarOf([["params", Buffer.from([...lines, ""].join("\n"))], ["job.sh", Buffer.from(job())], ...files]);
  return new Promise((resolve, reject) => {
    const child = spawn("ssh", [...SSH_OPTIONS, "--", target.host, REMOTE], { env, stdio: ["pipe", "pipe", "pipe"], timeout: files.length ? UPLOAD_MS : QUICK_MS, signal });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out = (out + d).slice(-OUTPUT_LIMIT); });
    child.stderr.on("data", (d) => { err = (err + d).slice(-OUTPUT_LIMIT); });
    child.stdin.on("error", () => undefined); // Verbindung weg: der Ausgang von ssh sagt, warum
    child.on("error", () => reject(new UpdateProblem(signal?.aborted ? "unreachable" : "failed")));
    child.on("close", (code, signal) => {
      const answer = /^BASED_(STATE|REFUSED|STARTED) ?(.*)$/m.exec(out);
      if (answer?.[1] === "REFUSED") return reject(new UpdateProblem(/^[a-z-]{1,40}$/.test(answer[2]) ? answer[2] : "failed"));
      if (answer?.[1] === "STARTED") return resolve({ started: true });
      if (answer && code === 0) {
        try { return resolve({ state: JSON.parse(answer[2]) }); } catch { /* unlesbar: unten */ }
      }
      reject(new UpdateProblem(signal ? "unreachable" : reason(code, err)));
    });
    child.stdin.end(body);
  });
}
