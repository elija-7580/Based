// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, rmdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { AgentReplays, REPLAY_BYTES, type ReplayStorage } from "@based/brain";
import type { Logger } from "./log.js";

const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const associatedData = (id: string) => Buffer.from("based-agent-replay/v1/" + id);
const directory = (path: string | undefined) => {
  if (!path || !isAbsolute(path) || !process.getuid) throw new Error("Set BASED_REPLAY_DIR to a dedicated absolute path on a POSIX system.");
  return resolve(path);
};

/** Explicit setup only. Never create a new key silently over existing recordings. */
export function initReplayDirectory(path: string | undefined) {
  const dir = directory(path);
  mkdirSync(dir, { mode: 0o700 });
  try {
    writeFileSync(dir + ".key", randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (err) {
    rmdirSync(dir);
    throw err;
  }
}

function readPrivate(file: string, max: number) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = fstatSync(fd);
    if (!s.isFile() || s.uid !== process.getuid!() || (s.mode & 0o077) || s.nlink !== 1 || s.size > max) {
      throw new Error("Invalid private replay file.");
    }
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

export function replayStorage(path: string | undefined): ReplayStorage {
  const dir = directory(path);
  const s = lstatSync(dir);
  if (!s.isDirectory() || s.uid !== process.getuid!() || (s.mode & 0o077)) throw new Error("Replay directory must be private.");
  const key = readPrivate(dir + ".key", 32);
  if (key.length !== 32) throw new Error("Invalid replay key.");
  const file = (id: string) => {
    if (!idPattern.test(id)) throw new Error("Invalid replay ID.");
    return join(dir, id + ".rpl");
  };
  return {
    ids() {
      const rows = readdirSync(dir).filter(f => f.endsWith(".rpl") && idPattern.test(f.slice(0, -4)));
      return rows.map(f => ({ id: f.slice(0, -4), at: lstatSync(join(dir, f)).mtimeMs }))
        .sort((a, b) => b.at - a.at).map(r => r.id);
    },
    read(id) {
      const bytes = readPrivate(file(id), REPLAY_BYTES + 28);
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      decipher.setAAD(associatedData(id));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
    },
    write(id, body) {
      const dest = file(id);
      if (Buffer.byteLength(body) > REPLAY_BYTES) throw new Error("Replay too large.");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(associatedData(id));
      const data = Buffer.concat([cipher.update(body), cipher.final()]);
      const temp = dest + ".tmp";
      const fd = openSync(temp, "wx", 0o600);
      try {
        try { writeFileSync(fd, Buffer.concat([iv, cipher.getAuthTag(), data])); }
        finally { closeSync(fd); }
        renameSync(temp, dest);
      } catch (err) {
        rmSync(temp, { force: true });
        throw err;
      }
    },
    remove(id) { rmSync(file(id), { force: true }); },
  };
}

export function configuredReplays(log?: Logger) {
  const dir = process.env.BASED_REPLAY_DIR;
  if (!dir) return;
  try {
    const recorder = new AgentReplays({
      storage: replayStorage(dir),
      onSkip: () => log?.warning("replay: capture skipped, size limit or storage failure"),
    });
    recorder.setEnabled(true);
    return recorder;
  } catch {
    log?.warning("replay: disabled, check BASED_REPLAY_DIR and key permissions");
    return;
  }
}
