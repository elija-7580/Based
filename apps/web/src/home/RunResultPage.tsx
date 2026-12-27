// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ergebnis eines Laufs als Seite (Elija 24.12.2026: „diese Results sollten auch als Seite dargestellt werden …
// die sind gar nicht formatiert“). Der Lauf hat eine Zeile in der Datenbank „Runs“, ihr Inhalt ist das Ergebnis
// (brain agents/runRows.ts). Hier steht dieser Inhalt im gewöhnlichen Editor: formatiert, zu bearbeiten, zu
// kommentieren. Gibt es die Zeile nicht (Papierkorb, nur lesbar), steht der Text des Laufs da.
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { AgentText } from "../components/AgentText.js";
import { slots } from "../slots.js";
import { RunWrittenPages, useRunWritten } from "./RunWritten.js";
import type { PageReplica, StoreClient } from "../worker/client.js";

export function RunResultPage({ client, runID, fallback, plain, readOnly, onOpenPage }: { client: StoreClient; runID: string; fallback: string; /** Kein gelungenes Ergebnis (gescheitert, gestoppt): der Text des Laufs, keine Seite. */ plain: boolean; readOnly: boolean; onOpenPage: (id: string) => void }) {
  const [rowID, setRowID] = useState<string | null>();
  const [replica, setReplica] = useState<PageReplica>();
  useEffect(() => {
    let alive = true;
    setRowID(plain ? null : undefined);
    if (plain) return;
    client.agents<string | undefined>({ op: "rowOfRun", id: runID }).then((id) => { if (alive) setRowID(id ?? null); }, () => { if (alive) setRowID(null); });
    return () => { alive = false; };
  }, [client, runID, plain]);
  useEffect(() => {
    if (!rowID) return;
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(rowID).then((r) => { if (alive) { opened = r; setReplica(r); } else r.close(); }, () => { if (alive) setRowID(null); });
    return () => { alive = false; opened?.close(); setReplica(undefined); };
  }, [client, rowID]);

  const written = useRunWritten(client, plain ? undefined : runID);
  const Editor = slots.PageEditor;
  if (rowID === undefined || (!plain && !written) || (rowID && !replica)) return <p className="t-desc" aria-busy="true">Opening…</p>;
  // Hat der Lauf eine Seite angelegt, steht sie vorn; sagt er selbst nichts dazu, steht sie allein.
  return <>
    <RunWrittenPages client={client} written={written} readOnly={readOnly} onOpenPage={onOpenPage} />
    {written?.pageOnly ? rowID ? <span className="task-actions"><BasedButton label="Open run" variant="ghost" onClick={() => onOpenPage(rowID)} /></span> : null
      : !rowID || !replica || !Editor ? <AgentText text={fallback} testID="agent-result" />
      : <div className="run-result-page" data-testid="agent-result">
        <Editor key={rowID} store={replica.store} pageID={rowID} readOnly={readOnly} onOpenPage={onOpenPage} />
        <span className="task-actions"><BasedButton label="Open as page" variant="ghost" onClick={() => onOpenPage(rowID)} /></span>
      </div>}
  </>;
}
