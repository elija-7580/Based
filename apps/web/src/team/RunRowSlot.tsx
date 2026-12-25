// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Steckplatz unter einer Datenbankzeile: gehört die Zeile zur Datenbank „Runs“, steht hier der Abschnitt „Run“
// (team/RunRow.tsx). Dieser Teil liegt im Start-Paket und bleibt deshalb klein: der Abschnitt selbst hängt an Chat und
// Agenten und wird erst für eine solche Zeile nachgeladen (BSD-595: die Beta lädt keinen Chat- oder Agenten-Code).
import { lazy, Suspense, useEffect, useState } from "react";
import type { RowActivityProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";

const Body = lazy(() => import("./RunRow.js").then((m) => ({ default: m.RunRowBody })));

let client: StoreClient | undefined;
/** In main.tsx: den Client bekannt machen (der Steckplatz bekommt nur die Zeile). */
export function connectRunRow(c: StoreClient) { client = c; }

/** Für Zeilen der Datenbank „Runs“: der Lauf dahinter. Für jede andere Zeile nichts. */
export function RunRow({ rowID, readOnly }: RowActivityProps) {
  const c = client;
  const [runID, setRunID] = useState<string>();
  useEffect(() => {
    let alive = true;
    setRunID(undefined);
    c?.agents<string | undefined>({ op: "runOfRow", rowID }).then((id) => { if (alive) setRunID(id); }, () => undefined);
    return () => { alive = false; };
  }, [c, rowID]);
  return c && runID ? <Suspense fallback={null}><Body client={c} runID={runID} readOnly={readOnly} /></Suspense> : null;
}
