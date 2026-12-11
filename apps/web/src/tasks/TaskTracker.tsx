// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Tasks“ (Elija 11.12.2026, Stand wie Macro: eine Aufgabe ist ein Dokument mit Eigenschaften): der eine
// Aufgaben-Tracker des Workspaces – eine gewöhnliche Datenbank (createTaskTracker in @based/core) mit festen Kennungen,
// gezeigt mit denselben Ansichten wie jede Datenbankseite (Liste, Board, Gantt, nach Projekt, Kalender). Angelegt wird
// er beim ersten Öffnen des Bereichs; er steht auch als Seite „Tasks“ im Seitenbaum. Trägt man in „Assignee“ einen
// Agenten oder Squad ein, übernimmt der die Aufgabe (packages/brain agents/taskRows.ts).
import { isTaskTracker, valueCase, type WorkspaceStore } from "@based/core";
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { slots } from "../slots.js";
import type { PageReplica, ShellState, StoreClient } from "../worker/client.js";

const noop = () => () => undefined;

/** „4 open · 1 in review“ für den Kopf; leer ohne Aufgaben. */
export function taskCount(store: WorkspaceStore, databaseID: string): string {
  const db = store.databases.get(databaseID);
  const status = db?.properties.find((p) => p.type === "status");
  if (!db) return "";
  const last = (status?.statusGroups?.length ?? 0) - 1;
  const review = status?.options?.find((o) => o.name.toLowerCase() === "in review")?.id;
  let open = 0, inReview = 0;
  for (const id of store.children("d:" + databaseID)) {
    const row = store.blocks.get(id);
    if (!row || row.trashedAt !== undefined || row.props?.isTemplate === true) continue;
    const v = status ? valueCase(row.values?.[status.id])?.[1] : undefined;
    if (status && typeof v === "string" && last >= 0 && status.statusGroups![last]!.optionIDs.includes(v)) continue;
    open += 1;
    if (review && v === review) inReview += 1;
  }
  return open === 0 ? "" : `${open} open${inReview ? ` · ${inReview} in review` : ""}`;
}

export function TaskTracker({ client, state, onCount }: { client: StoreClient; state: ShellState; onCount: (text: string | undefined) => void }) {
  const [tracker, setTracker] = useState<{ blockID: string; trashed: boolean } | null>();
  const [replica, setReplica] = useState<PageReplica>();
  const [failed, setFailed] = useState<string>();
  const trashedNow = tracker ? state.outline?.trash.some((x) => x.id === tracker.blockID) ?? tracker.trashed : false;

  useEffect(() => {
    if (!state.ready) return;
    let alive = true;
    client.command<{ blockID: string; trashed: boolean } | undefined>({ op: "ensureTasks" }).then((t) => { if (alive) setTracker(t ?? null); }, (e: unknown) => { if (alive) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [client, state.ready]);

  const blockID = tracker && !trashedNow ? tracker.blockID : undefined;
  useEffect(() => {
    if (!blockID) return;
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(blockID).then((r) => {
      if (alive) { opened = r; setReplica(r); } else r.close();
    }, (e: Error) => { if (alive) setFailed(e.message); });
    return () => { alive = false; opened?.close(); setReplica(undefined); };
  }, [client, blockID]);

  const store = replica?.store;
  const revision = useSyncExternalStore(store ? (fn) => store.observe(() => fn()) : noop, () => store?.revision ?? -1);
  const block = store && blockID ? store.blocks.get(blockID) : undefined;
  const databaseID = isTaskTracker(block) && typeof block?.props?.databaseID === "string" ? block.props.databaseID : undefined;
  const count = useMemo(() => (store && databaseID ? taskCount(store, databaseID) : ""), [store, databaseID, revision]);
  useEffect(() => { onCount(count || undefined); return () => onCount(undefined); }, [count, onCount]);

  if (failed) return <p className="t-desc" role="alert">Couldn't open your tasks: {failed}</p>;
  if (tracker === null) return <p className="t-desc">Tasks can't be set up in this workspace.</p>;
  if (tracker && trashedNow) {
    return (
      <div className="tasks-trashed" data-testid="tasks-trashed">
        <p className="t-desc">Your task list is in the Trash.</p>
        <BasedButton variant="secondary" label="Restore" onClick={() => { void client.command({ op: "restore", ids: [tracker.blockID] }).then(() => setTracker({ ...tracker, trashed: false })); }} />
      </div>
    );
  }
  const View = slots.DatabaseView;
  if (!store || !blockID || !databaseID || !View) return <div className="screen-loading" role="status" aria-label="Loading tasks" />;
  return (
    <div className="page-body" data-testid="tasks-tracker">
      <View store={store} blockID={blockID} databaseID={databaseID} readOnly={state.status.state === "readonly"} onOpenPage={(id) => { location.hash = "page-" + id; }} asPage />
    </div>
  );
}
