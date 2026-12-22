// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { useRef, useState } from "react";
import { isGuest } from "../shell/guest.js";
import { canConfirm, decideServerChange, serverLabel } from "../shell/serverChange.js";
import type { StoreClient } from "../worker/client.js";
import type { StatusInfo } from "../worker/protocol.js";

export const ServerChangeDialog = guarded("ServerChangeDialog", ServerChangeDialogContent);
function ServerChangeDialogContent({ client, status }: { client: StoreClient; status: StatusInfo }) {
  const change = status.serverChange;
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!change) return error ? (
    <BasedDialog open title="Sync settings" onClose={() => setError(undefined)}>
      <p role="alert" className="t-desc">{error}</p>
    </BasedDialog>
  ) : null;
  const behind = change.reason === "behind";
  const allowed = !isGuest() && canConfirm(client, change);
  const decide = async (approve: boolean) => {
    if (pending.current || (approve && !allowed)) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (!await decideServerChange(client, change, approve)) setError("The sync settings have changed. Check the current server in Settings.");
    } catch {
      setError("Could not save your decision. Check Sync in Settings before restarting Based.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const cancel = () => void decide(false);
  const preview = status.changePreview;
  return (
    <BasedDialog open title={behind ? "Server history has changed" : "Switch sync servers?"} busy={busy} onClose={cancel} testID="server-change"
      actions={<>
        <BasedButton label="Disconnect" disabled={busy} onClick={cancel} />
        {allowed && <BasedButton label="Merge and sync" variant="danger" disabled={busy} onClick={() => void decide(true)} />}
      </>}>
      <p className="t-desc">{behind ? "The server no longer has everything this device already synced with it. It was probably restored from a backup." : "This workspace previously synced with another server."}</p>
      {!behind && change.from && <p className="t-desc" style={{ overflowWrap: "anywhere" }}>Previous server · <bdi>{serverLabel(change.from)}</bdi></p>}
      <p className="t-label" style={{ overflowWrap: "anywhere" }}>Destination · <bdi>{serverLabel(change.to)}</bdi></p>
      {preview && <p className="t-desc">Items on this device · {preview.records.toLocaleString()}<br />Queued uploads · {preview.uploads.toLocaleString()}</p>}
      <p className="t-desc">{allowed
        ? "Merging sends everything on this device, including files, to this server and brings back what the server is missing. Newer edits and deletions win on both sides. You cannot undo the transfer."
        : "Only the owner can approve this transfer in the window where the server was selected."}</p>
      <p className="t-desc">Disconnect keeps your local data and stops sync.</p>
      {error && <p role="alert" className="t-desc">{error}</p>}
    </BasedDialog>
  );
}
