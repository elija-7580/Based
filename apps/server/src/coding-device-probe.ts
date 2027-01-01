// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import type { CodingSessions } from "@based/brain";
import { allowedFolder } from "./agent-hosts.js";
import type { DeviceProbe } from "./device-placement.js";

export function codingDeviceProbe(coding?: CodingSessions, env = process.env as Readonly<Record<string, string | undefined>>): DeviceProbe {
  return (folder, tool) => {
    const path = folder && coding && isAbsolute(folder) && allowedFolder(coding, folder);
    const command = tool && coding?.agents().find(a => a.id === tool)?.command;
    const binaries = !command ? [] : isAbsolute(command) ? [command] :
      (env.PATH ?? "").split(delimiter).filter(isAbsolute).map(dir => join(dir, command));
    let folderReady = !folder;
    try { if (path) folderReady = statSync(path).isDirectory(); } catch { /* Removed after resolution. */ }
    const toolsReady = !tool || binaries.some(binary => {
      try { accessSync(binary, constants.X_OK); return statSync(binary).isFile(); } catch { return false; }
    });
    return { folderReady, toolsReady };
  };
}
