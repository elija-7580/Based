// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { BasedDialog } from "@based/ui/astryx";
import { registerCapabilities } from "../shell/capabilities.js";
import type { ObjectRef } from "../shell/objects.js";
import type { StoreClient } from "../worker/client.js";
import type { ManualAction } from "../shell/workspaceJobs.js";
import { LinkedTask } from "./LinkedTask.js";
import { WorkspaceAction } from "./WorkspaceAction.js";
import { Connected } from "./Connected.js";
import { ViewBoundary } from "../shell/ViewBoundary.js";

export function ObjectActions({ client }: { client: StoreClient }) {
  const [{ ref, job }, show] = useState<{ ref?: ObjectRef; job?: ManualAction | undefined }>({});
  useEffect(() => registerCapabilities((ref, job) => show({ ref, job }), id =>
    !!client.getState().agents?.runs.some(r => r.id === id && r.data.external && r.data.status !== "cancelled")), [client]);
  if (!ref) return null;
  const close = () => show({});
  return (
    <ViewBoundary area="ObjectActions" close={close}>
      {job === "linkedTask" ? <LinkedTask id={ref.id} client={client} close={close} /> : job ? <WorkspaceAction key={job + ref.id} client={client} job={job} id={ref.id} close={close} /> : <BasedDialog open onClose={close} title={client.getState().titles.get(ref.id) || ref.type}>
        <Connected key={ref.id} id={ref.id} client={client} />
      </BasedDialog>}
    </ViewBoundary>
  );
}
