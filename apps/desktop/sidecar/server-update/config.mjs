// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Welcher Server? Dieselbe Datei wie scripts/update.sh (~/.config/based/update.env). Sie wird gelesen, nicht ausgeführt:
// Ziel und Ordner gelten nur, wenn weder ssh noch eine Shell sie anders verstehen kann.
import { lstatSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_DIR = "/opt/based-server";
const HOST = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9._:-]*$/;
/** Jeder Teil beginnt mit einem Buchstaben, einer Ziffer oder „_“: kein „..“, kein „-x“. */
export const DIR = /^(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)+$/;
const MAX_BYTES = 65_536;
const MAX_VALUE = 255;

/** Fehler mit einem festen Kürzel. Meldungen von ssh bleiben draußen: in ihnen stehen Adressen. */
export class UpdateProblem extends Error {
  constructor(code) { super(code); this.code = code; }
}

function valueOf(raw) {
  const text = raw.trim();
  const quoted = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(text);
  return quoted ? quoted[2] : text.replace(/\s+#.*$/, "");
}

/** @returns {{ host: string, dir: string } | undefined} `undefined`: kein Server eingetragen. */
export function parseUpdateEnv(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(BASED_UPDATE_[A-Z_]+)=(.*)$/.exec(line);
    if (m) values.set(m[1], valueOf(m[2]));
  }
  const host = values.get("BASED_UPDATE_HOST");
  if (!host) return undefined;
  const dir = values.get("BASED_UPDATE_DIR") || DEFAULT_DIR;
  if (!HOST.test(host) || !DIR.test(dir) || host.length > MAX_VALUE || dir.length > MAX_VALUE) throw new UpdateProblem("config-invalid");
  return { host, dir };
}

export function readTarget(home) {
  const file = join(home, ".config", "based", "update.env");
  let text;
  try {
    lstatSync(file);
  } catch {
    return undefined;
  }
  try {
    const info = statSync(file);
    // Die Datei bestimmt, wohin Code als root geht: nur dieser Nutzer darf sie ändern.
    if (!info.isFile() || info.size > MAX_BYTES || info.uid !== process.getuid?.() || (info.mode & 0o022)) throw new UpdateProblem("config-invalid");
    text = readFileSync(file, "utf8");
  } catch {
    throw new UpdateProblem("config-invalid");
  }
  return parseUpdateEnv(text);
}
