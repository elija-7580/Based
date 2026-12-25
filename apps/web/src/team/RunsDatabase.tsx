// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Runs als gewöhnliche Datenbank (Elija 24.12.2026: „diese Runs gehören einfach in eine Datenbank“). Statt
// einer eigenen Sonderansicht zeigt der Reiter die Datenbank „Runs“ (core `ensureWorkspaceRuns`, brain
// agents/runRows.ts): Board nach Stand und Tabelle, mit Filter, Sortierung und eigenen Ansichten wie überall. Eine
// Zeile öffnet als Seite; ihr Inhalt ist das Ergebnis des Laufs. Aufbau wie der Bereich „Tasks“ (TaskTracker.tsx).
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { nativeListPage, type NativeListFrame } from "../mobile/NativeList.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { slots } from "../slots.js";
import type { PageReplica, ShellState, StoreClient } from "../worker/client.js";

/** `waiting`: der verbundene Server kennt „Runs“ noch nicht, neue Läufe kommen erst nach seinem Update in die Datenbank. */
interface RunsHome { blockID: string; trashed: boolean; waiting?: boolean }

export function RunsDatabase({ client, state, native }: { client: StoreClient; state: ShellState; native?: NativeListFrame }) {
  const [home, setHome] = useState<RunsHome | null>();
  const [replica, setReplica] = useState<PageReplica>();
  const [failed, setFailed] = useState<string>();
  const trashedNow = home ? state.outline?.trash.some((x) => x.id === home.blockID) ?? home.trashed : false;

  useEffect(() => {
    if (!state.ready) return;
    let alive = true;
    setFailed(undefined);
    client.agents<RunsHome | undefined>({ op: "ensureRuns" })
      .then((h) => { if (alive) setHome(h ?? null); }, (e: unknown) => { if (alive) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [client, state.ready]);

  const blockID = home && !trashedNow ? home.blockID : undefined;
  useEffect(() => {
    if (!blockID) return;
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(blockID).then((r) => {
      if (alive) { opened = r; setReplica(r); } else r.close();
    }, (e: Error) => { if (alive) setFailed(e.message); });
    return () => { alive = false; opened?.close(); setReplica(undefined); };
  }, [client, blockID]);

  if (failed) return <p className="t-desc" role="alert">Couldn't open the runs: {failed}</p>;
  if (home === null) return <p className="t-desc">Runs can't be set up in this workspace.</p>;
  if (home && trashedNow) {
    return (
      <div className="tasks-trashed" data-testid="runs-trashed">
        <p className="t-desc">The Runs database is in the Trash.</p>
        <BasedButton variant="secondary" label="Restore" onClick={() => {
          // nach dem Zurückholen gleich nachtragen, was in der Zwischenzeit gelaufen ist
          void client.command({ op: "restore", ids: [home.blockID] })
            .then(() => client.agents<RunsHome | undefined>({ op: "ensureRuns" }))
            .then((h) => setHome(h ?? { ...home, trashed: false }), (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
        }} />
      </div>
    );
  }
  const store = replica?.store;
  const databaseID = store && blockID ? store.blocks.get(blockID)?.props?.databaseID : undefined;
  const View = slots.DatabaseView;
  if (!store || !blockID || typeof databaseID !== "string" || !View) return <div className="screen-loading" role="status" aria-label="Loading runs" {...(native && nativeScreens() ? nativeListPage(native.page) : {})} />;
  return (
    <div className="page-body" data-testid="runs-database" data-letters="free">
      {home?.waiting ? <p className="t-desc" role="status">New runs appear here after you update your Based server.</p> : null}
      <View store={store} blockID={blockID} databaseID={databaseID} readOnly={state.status.state === "readonly"} onOpenPage={(id) => { location.hash = "page-" + id; }} asPage narrowList native={native} />
    </div>
  );
}
