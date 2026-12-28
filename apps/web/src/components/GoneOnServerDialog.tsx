// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Dieses Gerät war länger als 90 Tage ohne Verbindung und hat etwas geändert, das inzwischen gelöscht ist. Der Nutzer
// entscheidet, ob es zurückkommt (docs/sync-protocol.md, „Gelöscht, während ein Gerät weg war“).
import { BasedButton, BasedCheck, BasedDialog } from "@based/ui/astryx";
import { useState } from "react";
import { goneReview, usePostponed } from "../shell/goneOnServer.js";
import { guarded } from "../shell/ViewBoundary.js";
import type { StoreClient } from "../worker/client.js";
import type { StatusInfo } from "../worker/protocol.js";

type Item = NonNullable<StatusInfo["goneOnServer"]>[number];

const nameOf = (item: Item) => item.title.trim() || (item.kind === "text" ? "Empty text" : "Untitled");
const placeOf = (item: Item) => (item.kind === "text" ? (item.page !== undefined ? `Text in ${item.page.trim() || "Untitled"}` : "Text") : item.kind === "database" ? "Database with all its rows" : "Page with everything in it");
const pageOf = (item: Item) => (item.kind !== "text" && item.key.startsWith("block:") ? item.key.slice("block:".length) : undefined);

export const GoneOnServerDialog = guarded("GoneOnServerDialog", GoneOnServerContent);
function GoneOnServerContent({ client, status, onOpen }: { client: StoreClient; status: StatusInfo; onOpen: (page: string) => void }) {
  const items = status.goneOnServer ?? [];
  const postponed = usePostponed();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (items.length === 0 || status.serverChange || items.every((i) => postponed.has(i.key))) return null;
  const chosen = items.filter((i) => !off.has(i.key));
  const close = () => goneReview.postpone(items.map((i) => i.key));
  const decide = async (keep: boolean) => {
    if (busy || chosen.length === 0) return;
    setBusy(true);
    setError(undefined);
    try {
      if (!await client.decideGone(chosen.map((i) => i.key), keep)) setError("Sync is off. Connect to your server in Settings first.");
      else setOff(new Set());
    } catch {
      setError("Based could not save your decision. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  };
  const some = items.length > 1 ? ` ${chosen.length}` : "";
  return (
    <BasedDialog open title={items.length === 1 ? "Keep this or delete it?" : `Keep these ${items.length} or delete them?`} busy={busy} onClose={close} testID="gone-on-server"
      actions={<>
        <BasedButton label="Decide later" variant="ghost" disabled={busy} onClick={close} />
        <BasedButton label={`Delete${some}`} variant="danger" disabled={busy || chosen.length === 0} onClick={() => void decide(false)} />
        <BasedButton label={`Keep${some}`} variant="primary" disabled={busy || chosen.length === 0} onClick={() => void decide(true)} />
      </>}>
      <p className="t-desc">This device was offline for more than 90 days. You changed {items.length === 1 ? "this" : "these"} here, and {items.length === 1 ? "it was" : "they were"} deleted on your server in the meantime.</p>
      <ul className="gone-list">
        {items.map((item) => {
          const page = pageOf(item);
          return (
            <li key={item.key}>
              {items.length > 1
                ? <BasedCheck label={nameOf(item)} description={placeOf(item)} checked={!off.has(item.key)} disabled={busy}
                    onChange={(on) => setOff((was) => { const next = new Set(was); if (on) next.delete(item.key); else next.add(item.key); return next; })} />
                : <div className="gone-item"><p className="t-label">{nameOf(item)}</p><p className="t-desc">{placeOf(item)}</p></div>}
              {page !== undefined ? <BasedButton label="Open" variant="ghost" ariaLabel={`Open ${nameOf(item)}`} disabled={busy} onClick={() => { close(); onOpen(page); }} /> : null}
            </li>
          );
        })}
      </ul>
      <p className="t-desc">Keep brings {items.length === 1 ? "it" : "them"} back on all your devices. Delete removes {items.length === 1 ? "it" : "them"} here too, with your changes. You cannot undo this.</p>
      <p className="t-desc">Until you decide, {items.length === 1 ? "it stays" : "they stay"} only on this device. You can come back to this in Settings, Sync &amp; server.</p>
      {error && <p role="alert" className="t-desc">{error}</p>}
    </BasedDialog>
  );
}
