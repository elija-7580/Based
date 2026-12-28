// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Coding an einer Aufgabe (28.12.2026): Sitzung beginnen und, wenn der Server der Sitzung diesen Workspace nicht kennt
// (lokaler Server der Mac-App, Sync über einen anderen), den Lauf an der Aufgabe von hier aus nachführen. Gerechnet wird
// im Kern (brain agents/codingRuns.ts), wie auf dem Server.
import { makeRecordID } from "@based/core";
import { isRunFinished, type CodingRunSession, type CodingSessionView, type CodingTask } from "@based/brain";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { StoreClient } from "../worker/client.js";
import type { CodingModel } from "./model.js";

const noSub = () => () => undefined;

/** Die Aufgabe, neu geholt, wenn sich Läufe oder Projekte ändern. `undefined`: lädt, `null`: keine Aufgabe. */
export function useCodingTask(client: StoreClient | undefined, rowID: string | undefined): CodingTask | null | undefined {
  const agents = useSyncExternalStore(client?.subscribe ?? noSub, () => client?.getState().agents);
  const ready = useSyncExternalStore(client?.subscribe ?? noSub, () => client?.getState().ready);
  const [got, setGot] = useState<{ rowID: string; task: CodingTask | null }>();
  useEffect(() => {
    if (!client || !rowID || !ready) return;
    let live = true;
    void client.agents<CodingTask | undefined>({ op: "codingTask", rowID }).then((t) => { if (live) setGot({ rowID, task: t ?? null }); }, () => undefined);
    return () => { live = false; };
  }, [client, rowID, ready, agents]);
  return got && got.rowID === rowID ? got.task : undefined;
}

/** So lange wartet der Beginn höchstens auf den Abgleich. Ohne Verbindung geht es ohne ihn weiter. */
const ARRIVE_MS = 5_000;

/**
 * Lokale Änderungen gehen erst nach einer kurzen Pause hinaus. Der Server gibt dem Agenten die Werkzeuge des Workspaces
 * aber nur für eine Aufgabe, die er schon kennt, und entscheidet das beim Anlegen der Sitzung für ihre ganze Dauer.
 */
async function taskArrives(client: StoreClient): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([client.syncNow().catch(() => undefined), new Promise<void>((r) => { timer = setTimeout(r, ARRIVE_MS); })]);
  clearTimeout(timer);
}

/** Sitzung anlegen, an der Aufgabe eintragen und mit ihrem Text beginnen. Rückgabe: Kennung der Sitzung, wenn sie läuft. */
export async function startCodingOnTask(client: StoreClient, model: CodingModel, input: { agent: string; cwd: string; worktree?: boolean; account?: string }, rowID: string, instructions: string): Promise<string | undefined> {
  const runID = makeRecordID();
  await taskArrives(client);
  const s = await model.create({ ...input, work: { rowID, runID } });
  if (!s || s.state === "failed") return undefined;
  const { brief } = await client.agents<{ brief: string }>({
    op: "startCodingRun", runID, rowID, agentName: s.agentName, coding: { session: s.id, folder: s.cwd, ...(s.work?.place ? { place: s.work.place } : {}) }, instructions,
  });
  followCodingWork(client, model);
  await model.send(brief);
  return s.id;
}

const followed = new WeakMap<CodingModel, StoreClient>();

/**
 * Läufe an Aufgaben nachführen, die der Server nicht selbst führt, bis die App schließt. Solange eine solche Sitzung
 * offen ist, bleibt die Liste der Sitzungen frisch, auch wenn man Coding verlässt.
 */
export function followCodingWork(client: StoreClient, model: CodingModel): void {
  if (followed.get(model) === client) return;
  followed.set(model, client);
  const seen = new Map<string, string>(), open = new Set<string>();
  let release: (() => void) | undefined;
  const mine = (s: CodingSessionView) => s.work !== undefined && !s.work.tracked;
  const put = (runID: string, session?: CodingRunSession) => {
    const key = JSON.stringify(session ? [session.id, session.state, session.asking, session.eventCount > 0] : "gone");
    if (seen.get(runID) === key) return;
    seen.set(runID, key);
    client.agents({ op: "followCodingRun", runID, ...(session ? { session } : {}) }).catch(() => { seen.delete(runID); });
  };
  const look = () => {
    const { sessions, inbox, loading } = model.getState(), runs = client.getState().agents?.runs;
    if (loading || !runs || client.getState().status.state === "readonly") return;
    const working = sessions.filter(mine);
    for (const s of working) {
      const run = runs.find((r) => r.id === s.work!.runID);
      if (!run) continue;
      if (!isRunFinished(run.data.status)) open.add(run.id);
      // Eben in Based gestoppt: der Agent hört auf, die Sitzung bleibt offen.
      else if (open.delete(run.id) && run.data.status === "cancelled" && s.state === "running") void model.client.cancel(s.id).catch(() => undefined);
      if (!isRunFinished(run.data.status)) put(run.id, { id: s.id, agentName: s.agentName, state: s.state, eventCount: s.eventCount || (s.state === "running" ? 1 : 0), asking: inbox.some((i) => i.sessionId === s.acpSessionId) });
    }
    // Der Server wurde neu gestartet: seine früheren Sitzungen gibt es nicht mehr.
    const place = model.client.place;
    if (place) for (const r of runs) {
      if (r.data.coding?.place === place && !r.data.coding.host && !isRunFinished(r.data.status) && !sessions.some((s) => s.id === r.data.coding!.session || s.work?.runID === r.id)) put(r.id);
    }
    const busy = working.some((s) => s.state !== "closed" && s.state !== "failed");
    if (busy) release ??= model.watch();
    else { const f = release; release = undefined; f?.(); }
  };
  model.subscribe(look);
  client.subscribe(look);
  look();
}
