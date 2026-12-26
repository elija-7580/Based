// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Dialoge zu einem Ding: verknüpfte Aufgabe, Workspace-Aktion, Verbundenes. Öffnen: ObjectActionsHost.tsx.
import { BasedDialog } from "@based/ui/astryx";
import type { ObjectRef } from "../shell/objects.js";
import type { StoreClient } from "../worker/client.js";
import type { ManualAction } from "../shell/workspaceJobs.js";
import { LinkedTask } from "./LinkedTask.js";
import { WorkspaceAction } from "./WorkspaceAction.js";
import { Connected } from "./Connected.js";

export function ObjectActionDialog({ client, target, job, onClose: close }: { client: StoreClient; target: ObjectRef; job?: ManualAction | undefined; onClose: () => void }) {
  if (job === "linkedTask") return <LinkedTask id={target.id} client={client} close={close} />;
  if (job) return <WorkspaceAction key={job + target.id} client={client} job={job} id={target.id} close={close} />;
  return <BasedDialog open onClose={close} title={client.getState().titles.get(target.id) || target.type}>
    <Connected key={target.id} id={target.id} client={client} />
  </BasedDialog>;
}
