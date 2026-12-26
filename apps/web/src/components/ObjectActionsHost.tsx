// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { registerCapabilities } from "../shell/capabilities.js";
import type { ObjectRef } from "../shell/objects.js";
import type { StoreClient } from "../worker/client.js";
import type { ManualAction } from "../shell/workspaceJobs.js";
import { ObjectActionDialog } from "./viewParts.js";

/** Meldet die Befehle der Dinge an (Rechtsklick, ⌘K) und zeigt den Dialog dazu; dessen Code lädt mit dem ersten Öffnen. */
export function ObjectActions({ client }: { client: StoreClient }) {
  const [{ ref, job }, show] = useState<{ ref?: ObjectRef; job?: ManualAction | undefined }>({});
  useEffect(() => registerCapabilities((ref, job) => show({ ref, job }), id =>
    !!client.getState().agents?.runs.some(r => r.id === id && r.data.external && r.data.status !== "cancelled")), [client]);
  return ref ? <ObjectActionDialog client={client} target={ref} job={job} onClose={() => show({})} /> : null;
}
