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
      {behind && <p className="t-desc">It no longer has everything this device synced with it, probably after a restore from a backup.</p>}
      {!behind && change.from && <p className="t-desc" style={{ overflowWrap: "anywhere" }}>From <bdi>{serverLabel(change.from)}</bdi></p>}
      <p className="t-label" style={{ overflowWrap: "anywhere" }}>To <bdi>{serverLabel(change.to)}</bdi></p>
      {preview && <p className="t-desc">{preview.records.toLocaleString()} {preview.records === 1 ? "item" : "items"}{preview.uploads ? `, ${preview.uploads.toLocaleString()} ${preview.uploads === 1 ? "file" : "files"} to upload` : ""}</p>}
      <p className="t-desc">{allowed
        ? "Merging sends everything on this device, including files, to this server. Newer edits and deletions win on both sides. You can’t undo this."
        : "Only the owner can approve this transfer in the window where the server was selected."}</p>
      <p className="t-desc">Disconnect stops sync and keeps what is on this device.</p>
      {error && <p role="alert" className="t-desc">{error}</p>}
    </BasedDialog>
  );
}
