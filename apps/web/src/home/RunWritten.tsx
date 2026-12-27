// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was ein Lauf geschrieben hat, steht am Lauf (Elijá, 26.12.2026: „wo ist hier das Briefing selber?“): die angelegte
// Seite selbst, lesbar und zu bearbeiten, weitere als Knopf. Ein Baustein für die Lauf-Seite, Home und Agents.
import { BasedButton, BasedEmbed } from "@based/ui/astryx";
import type { RunWritten } from "@based/brain";
import { useEffect, useState } from "react";
import { Icon } from "../icons.js";
import { slots } from "../slots.js";
import type { PageReplica, StoreClient } from "../worker/client.js";
import "./home.css";

/** `undefined`: noch nicht gelesen. `done`: ist der Lauf zu Ende (dann ändert sich nichts mehr)? */
export function useRunWritten(client: StoreClient, runID: string | undefined, done = true): RunWritten | undefined {
  const [written, setWritten] = useState<{ runID: string; value: RunWritten }>();
  useEffect(() => {
    if (!runID) return;
    let alive = true;
    const set = (value: RunWritten | undefined) => { if (alive) setWritten({ runID, value: value ?? { pages: [], pageOnly: false } }); };
    client.agents<RunWritten | undefined>({ op: "runWritten", id: runID }).then(set, () => set(undefined));
    return () => { alive = false; };
  }, [client, runID, done]);
  return written && written.runID === runID ? written.value : undefined;
}

function Written({ client, pageID, title, readOnly, onOpenPage }: { client: StoreClient; pageID: string; title: string; readOnly: boolean; onOpenPage: (id: string) => void }) {
  const [replica, setReplica] = useState<PageReplica>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(pageID).then((r) => { if (alive) { opened = r; setReplica(r); } else r.close(); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; opened?.close(); setReplica(undefined); };
  }, [client, pageID]);
  const Editor = slots.PageEditor;
  return (
    <BasedEmbed icon={<Icon name="page" size={16} />} title={title} testID="run-written-page"
      aside={<BasedButton label="Open" ariaLabel={`Open “${title}”`} variant="ghost" onClick={() => onOpenPage(pageID)} />}>
      {failed ? <p className="t-desc" role="status">This page could not be opened.</p>
        : !replica || !Editor ? <p className="t-desc" aria-busy="true">Opening…</p>
        : <div className="run-result-page"><Editor key={pageID} store={replica.store} pageID={pageID} readOnly={readOnly} embedded onOpenPage={onOpenPage} /></div>}
    </BasedEmbed>
  );
}

/** Die erste angelegte Seite offen, bis zu drei weitere als Knopf. Ohne angelegte Seite nichts. */
export function RunWrittenPages({ client, written, readOnly, onOpenPage }: { client: StoreClient; written: RunWritten | undefined; readOnly: boolean; onOpenPage: (id: string) => void }) {
  const first = written?.pages.find((p) => p.created);
  if (!written || !first) return null;
  const more = written.pages.filter((p) => p !== first).slice(0, 3);
  return (
    <div className="run-written" data-testid="run-written">
      <Written key={first.pageID} client={client} pageID={first.pageID} title={first.label || "Untitled"} readOnly={readOnly} onOpenPage={onOpenPage} />
      {more.length ? <span className="task-actions">{more.map((p) => <BasedButton key={p.pageID} label={`Open “${p.label || "Untitled"}”`} variant="ghost" onClick={() => onOpenPage(p.pageID)} />)}</span> : null}
    </div>
  );
}
