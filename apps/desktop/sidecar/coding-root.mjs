// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** The server already reads BASED_CODING_ROOTS. Never add the entire home as an implicit coding root. */
export function desktopCodingArgs(home, env) {
  if (env.BASED_CODING_ROOT) return ["--coding-root", env.BASED_CODING_ROOT];
  if (env.BASED_CODING_ROOTS?.split(":").some(Boolean)) return [];

  for (const name of ["Based Projects", "Based Projects (Local)"]) {
    const folder = join(home, name);
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const info = lstatSync(folder);
      if (info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o777) === 0o700) {
        return ["--coding-root", folder];
      }
    } catch {
      // Leave existing files and permissions intact and try the alternate name.
    }
  }
  console.warn("Coding is off. Based could not open a private projects folder in your home directory.");
  return [];
}
