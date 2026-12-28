// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste des Bereichs Meetings (shell/areaSidebar.tsx): die letzten Aufnahmen, in der Liste und auf der Seite einer
// Aufnahme. Die Orte darüber (Calendar, Meetings, Voice notes) zeichnet die Hülle (shell/areaPlaces.tsx, CalendarPlaces).
import { BasedNavRow } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { Icon } from "../icons.js";
import { AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { CallListItem } from "../worker/calls.js";
import { setCallKind } from "./kind.js";

const RECENT = 8;

export function CallsSidebar({ client, state, calls: given, currentID, onNavigate }: {
  client: StoreClient; state: ShellState;
  /** Die schon geladene Liste (Bereichsliste); fehlt sie, lädt die Leiste selbst. */
  calls?: readonly CallListItem[] | undefined;
  /** Die offene Aufnahme (Seite einer Aufnahme). */
  currentID?: string;
  onNavigate: (r: Route) => void;
}) {
  const [own, setOwn] = useState<CallListItem[]>();
  const load = given === undefined;
  const revision = useObjectRevision(client);
  useEffect(() => {
    if (!load || !state.ready) return;
    let live = true;
    client.calls<CallListItem[]>({ op: "list" }).then((c) => { if (live) setOwn(c); }, () => undefined); // die letzte Liste bleibt stehen
    return () => { live = false; };
  }, [client, load, state.ready, state.titles, state.outline, revision]);
  const calls = given ?? own ?? [];
  return (
    <AreaSidebar label="Meetings">
      {calls.length > 0 ? (
        <AreaSection label="Recent">
          {calls.slice(0, RECENT).map((c) => (
            <BasedNavRow key={c.id} label={c.title} icon={<Icon name={c.kind === "voiceNote" ? "mic" : "phone"} size={16} />} current={c.id === currentID}
              onClick={() => { setCallKind(c.id, c.kind); onNavigate({ name: "call", id: c.id }); }} />
          ))}
        </AreaSection>
      ) : null}
    </AreaSidebar>
  );
}
