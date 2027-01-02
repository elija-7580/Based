// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Steckplatz unter einer Datenbankzeile: gehört die Zeile zur Datenbank „Runs“, steht hier der Abschnitt „Run“
// (team/RunRow.tsx). Dieser Teil liegt im Start-Paket und bleibt deshalb klein: der Abschnitt selbst hängt an Chat und
// Agenten und wird erst für eine solche Zeile nachgeladen (BSD-595: die Beta lädt keinen Chat- oder Agenten-Code).
import { Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { part, PartLoading, sidePart } from "../shell/part.js";
import { nativeRows, symbolLead, useNativePart } from "../mobile/nativeScreens.js";
import { ViewBoundary } from "../shell/ViewBoundary.js";
import { LoadFailure } from "../shell/useSnapshot.js";
import type { RowActivityProps, RunBodyProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";

const Body = sidePart("Run", () => import("./RunRow.js").then((m) => m.RunRowBody));

const Pages = part(() => import("./RunRowBody.js").then((m) => m.RunPages));

let client: StoreClient | undefined;
/** In main.tsx: den Client bekannt machen (der Steckplatz bekommt nur die Zeile). */
export function connectRunRow(c: StoreClient) { client = c; }

/** So lange nach einem Fehler, bis still noch einmal gefragt wird; erst danach steht er da. */
const AGAIN_MS = 800;
/** `id` `undefined`: noch nicht bekannt, `null`: kein Lauf. `failed`: nicht geladen (Astra Runde 2, E5-020). */
function useRunOfRow(c: StoreClient | undefined, rowID: string): { id: string | null | undefined; failed: ReactNode } {
  const [run, setRun] = useState<{ rowID: string; id: string | null }>();
  const [failed, setFailed] = useState<string>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    const set = (id: string | undefined) => { if (alive) setRun({ rowID, id: id ?? null }); };
    let timer: ReturnType<typeof setTimeout> | undefined;
    setFailed(undefined);
    const ask = (last: boolean) => c?.agents<string | undefined>({ op: "runOfRow", rowID }).then(set, () => {
      if (!alive) return;
      if (last) setFailed(rowID); else timer = setTimeout(() => ask(true), AGAIN_MS);
    });
    void ask(false);
    return () => { alive = false; clearTimeout(timer); };
  }, [c, rowID, attempt]);
  return { id: run?.rowID === rowID ? run.id : undefined,
    failed: failed === rowID ? <LoadFailure label="the run of this page" retry={() => retry((n) => n + 1)} /> : null };
}

/** Text einer Zeile der Datenbank „Runs“ (Steckplatz `RunBody`): davor oder statt seiner die Seite, die der Lauf angelegt hat. */
export function RunBody({ rowID, readOnly, onOpenPage, children }: RunBodyProps) {
  const c = client;
  const { id: runID, failed } = useRunOfRow(c, rowID);
  // Den Hinweis zeigt der Abschnitt „Run“ darunter; der Text der Seite steht trotzdem da.
  if (failed) return <>{children}</>;
  if (runID === undefined && c) return null;
  if (!c || !runID) return <>{children}</>;
  return <RunText key={runID} client={c} runID={runID} readOnly={readOnly} onOpenPage={onOpenPage}>{children}</RunText>;
}

function Lost({ tell }: { tell: () => void }) {
  useLayoutEffect(tell, [tell]);
  return null;
}

/**
 * Angelegte Seiten, darunter der Text. Der Text steht neben dem nachgeladenen Teil, nicht darin: Sonst baute jeder stille
 * Versuch den Editor neu auf, und Getipptes ginge verloren. Kommt der Teil nicht an, steht der Text trotzdem da und bleibt.
 */
function RunText({ client: c, runID, readOnly, onOpenPage, children }: { client: StoreClient; runID: string } & Omit<RunBodyProps, "rowID">) {
  const [follows, setFollows] = useState<boolean>();
  const [lost, setLost] = useState(false);
  const [tellLost] = useState(() => () => setLost(true));
  return <>
    <ViewBoundary area="Run text" quiet idle={<Lost tell={tellLost} />}>
      <Suspense fallback={lost ? null : <PartLoading />}><Pages client={c} runID={runID} readOnly={readOnly} onOpenPage={onOpenPage} onText={setFollows} /></Suspense>
    </ViewBoundary>
    {lost || follows ? children : null}
  </>;
}

/** Für Zeilen der Datenbank „Runs“: der Lauf dahinter. Für jede andere Zeile nichts. */
export function RunRow({ rowID, readOnly, drawn }: RowActivityProps) {
  const c = client;
  const { id, failed } = useRunOfRow(c, rowID);
  const runID = id ?? undefined;
  // In der iPhone-App führt eine Zeile zum Lauf: Dort stehen seine Schritte und was er braucht. „agent-“ führte wieder hierher.
  const rows = nativeRows();
  useNativePart("run", drawn && runID ? { page: rowID, row: rows.row({ id: runID, title: "Open run", lead: symbolLead("agent") }, () => { location.hash = "agentlog-" + runID; }) } : undefined, rows.on);
  if (failed && !drawn) return failed;
  return c && runID && !drawn ? <Body client={c} runID={runID} readOnly={readOnly} /> : null;
}
