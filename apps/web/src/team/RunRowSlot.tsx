// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Steckplatz unter einer Datenbankzeile: gehört die Zeile zur Datenbank „Runs“, steht hier der Abschnitt „Run“
// (team/RunRow.tsx). Dieser Teil liegt im Start-Paket und bleibt deshalb klein: der Abschnitt selbst hängt an Chat und
// Agenten und wird erst für eine solche Zeile nachgeladen (BSD-595: die Beta lädt keinen Chat- oder Agenten-Code).
import { lazy, Suspense, useEffect, useState } from "react";
import { nativeRows, symbolLead, useNativePart } from "../mobile/nativeScreens.js";
import type { RowActivityProps, RunBodyProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";

const Body = lazy(() => import("./RunRow.js").then((m) => ({ default: m.RunRowBody })));

const Lead = lazy(() => import("./RunRowBody.js").then((m) => ({ default: m.RunBodyWithPages })));

let client: StoreClient | undefined;
/** In main.tsx: den Client bekannt machen (der Steckplatz bekommt nur die Zeile). */
export function connectRunRow(c: StoreClient) { client = c; }

/** `undefined`: noch nicht bekannt, `null`: kein Lauf. */
function useRunOfRow(c: StoreClient | undefined, rowID: string): string | null | undefined {
  const [run, setRun] = useState<{ rowID: string; id: string | null }>();
  useEffect(() => {
    let alive = true;
    const set = (id: string | undefined) => { if (alive) setRun({ rowID, id: id ?? null }); };
    c?.agents<string | undefined>({ op: "runOfRow", rowID }).then(set, () => set(undefined));
    return () => { alive = false; };
  }, [c, rowID]);
  return run?.rowID === rowID ? run.id : undefined;
}

/** Text einer Zeile der Datenbank „Runs“ (Steckplatz `RunBody`): davor oder statt seiner die Seite, die der Lauf angelegt hat. */
export function RunBody({ rowID, readOnly, onOpenPage, children }: RunBodyProps) {
  const c = client;
  const runID = useRunOfRow(c, rowID);
  if (runID === undefined && c) return null;
  if (!c || !runID) return <>{children}</>;
  return <Suspense fallback={null}><Lead client={c} runID={runID} readOnly={readOnly} onOpenPage={onOpenPage}>{children}</Lead></Suspense>;
}

/** Für Zeilen der Datenbank „Runs“: der Lauf dahinter. Für jede andere Zeile nichts. */
export function RunRow({ rowID, readOnly, drawn }: RowActivityProps) {
  const c = client;
  const runID = useRunOfRow(c, rowID) ?? undefined;
  // In der iPhone-App führt eine Zeile zum Lauf: Dort stehen seine Schritte und was er braucht. „agent-“ führte wieder hierher.
  const rows = nativeRows();
  useNativePart("run", drawn && runID ? { page: rowID, row: rows.row({ id: runID, title: "Open run", lead: symbolLead("agent") }, () => { location.hash = "agentlog-" + runID; }) } : undefined, rows.on);
  return c && runID && !drawn ? <Suspense fallback={null}><Body client={c} runID={runID} readOnly={readOnly} /></Suspense> : null;
}
