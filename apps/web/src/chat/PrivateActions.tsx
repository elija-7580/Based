// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedDialog, BasedPicker } from "@based/ui/astryx";
import { isTauri } from "../desktop.js";
import type { StoreClient } from "../worker/client.js";
import { connectPrivateActions } from "./privateActionsClient.js";

type Connection = NonNullable<Awaited<ReturnType<typeof connectPrivateActions>>>;

export function PrivateActions({ client }: { client: StoreClient }) {
  const [open, show] = useState(false);
  const [connection, setConnection] = useState<Connection>();
  const [revision, refresh] = useState(0);
  const [selected, select] = useState("");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  // Beim ersten Mal keine Verbindung: Sobald sie wieder da ist, wird noch einmal gefragt. Vorher gibt es hier keinen Knopf dafür.
  const state = useSyncExternalStore(client.subscribe, client.getState).status.state, away = state === "offline" || state === "error";
  useEffect(() => {
    const again = () => refresh(n => n + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, []);
  // Nur die Rückkehr zählt: Neu zu fragen, während die Verbindung gerade wegbricht, sperrte den Knopf unter dem Finger.
  useEffect(() => (away ? () => refresh(n => n + 1) : undefined), [away]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    connectPrivateActions(client, controller.signal).then(current => {
      if (controller.signal.aborted) return;
      setConnection(current);
      // Die Wahl steht fest, sobald das Fenster offen ist: Verschwindet sie, rückt keine andere Aktion unter den Knopf.
      const actions = current?.catalog.actions ?? [];
      if (open) select(was => was || (actions.find(a => a.latest?.status === "pending") ?? actions[0])?.id || "");
      fail(current ? "" : "Private actions unavailable.");
    }).catch(() => {
      if (!controller.signal.aborted) { setConnection(undefined); fail("Check your connection or server permissions."); }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, revision, open]);
  if (!open && !connection?.catalog.actions.length) return null;
  const list = connection?.catalog.actions ?? [];
  const action = selected ? list.find(a => a.id === selected) : list.find(a => a.latest?.status === "pending") ?? list[0];
  const current = action?.latest;
  const active = current?.status === "pending" || current?.status === "running";
  async function request() {
    if (!connection || !action || busy || loading || active) return;
    setBusy(true);
    try {
      const latest = await connection.send({ op: "request", action: action.id });
      setConnection(previous => previous === connection ? {
        ...connection, catalog: { actions: list.map(a => a.id === action.id ? { ...a, latest } : a) },
      } : previous);
      refresh(n => n + 1);
    } catch { fail("Could not confirm. Refresh before retrying."); }
    finally { setBusy(false); }
  }
  const close = () => { show(false); select(""); };
  return <>
    <BasedButton label="Private actions" variant="ghost" onClick={() => show(true)} />
    <BasedDialog open={open} title="Private actions" form onClose={close}
      actions={<><BasedButton label="Refresh" variant="ghost" disabled={busy} onClick={() => { setLoading(true); refresh(n => n + 1); }} />
        <BasedButton label="Done" onClick={close} /></>}>
      {connection && action ? <section className="fields">
        <BasedPicker label="Action" options={list.map(a => ({ id: a.id, label: a.title }))} value={action.id} onChange={select} />
        <p className="t-desc" style={{ overflowWrap: "anywhere" }}>{action.destination}</p>
        <p className="t-desc" style={{ overflowWrap: "anywhere" }}>Required · {action.fields.join(", ")}</p>
        {current && <p role="status" style={{ overflowWrap: "anywhere" }}>Last request · {current.status} · {current.id}</p>}
        <p className="t-desc">A standing approval runs immediately. For manual entry or approval, verify the address and use a browser the agent cannot control. Never paste secrets in chat.</p>
        <p style={{ overflowWrap: "anywhere" }}>{connection.ownerOrigin}</p>
        <section className="chat-contexts">
          <BasedButton label="Request action" disabled={busy || loading || active || !!error} onClick={() => void request()} />
          {!isTauri() && <BasedButton label="Open approvals" variant="ghost"
            onClick={() => window.open(connection.ownerOrigin, "_blank", "noopener,noreferrer")} />}
        </section>
      </section> : connection && list.length ? <section className="fields">
        <BasedPicker label="Action" options={list.map(a => ({ id: a.id, label: a.title }))} value="" defaultValue="" emptyLabel="Choose an action" onChange={select} />
        <p role="status">The action you had chosen is no longer available. Choose another one.</p>
      </section> : !error && <p role="status">No private actions available.</p>}
      {error && <p role="alert">{error}</p>}
    </BasedDialog>
  </>;
}
