// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste des Bereichs Calls (shell/areaSidebar.tsx): Ansichten mit Anzahl und die letzten Aufnahmen. Steht in der
// Liste (dort wählt sie den Filter) und auf der Seite einer Aufnahme (dort führt sie zurück in die Liste).
import { BasedNavRow } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { Icon } from "../icons.js";
import { AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { CallListItem } from "../worker/calls.js";
import { FILTERS, matchesFilter, type CallFilter } from "./model.js";

const RECENT = 8;

export function CallsSidebar({ client, state, calls: given, filter, onFilter, currentID, onNavigate }: {
  client: StoreClient; state: ShellState;
  /** Die schon geladene Liste (Bereichsliste); fehlt sie, lädt die Leiste selbst. */
  calls?: readonly CallListItem[] | undefined;
  filter?: CallFilter; onFilter?: (f: CallFilter) => void;
  /** Die offene Aufnahme (Seite einer Aufnahme). */
  currentID?: string;
  onNavigate: (r: Route) => void;
}) {
  const [own, setOwn] = useState<CallListItem[]>();
  const load = !onFilter;
  const revision = useObjectRevision(client);
  useEffect(() => {
    if (!load || !state.ready) return;
    let live = true;
    client.calls<CallListItem[]>({ op: "list" }).then((c) => { if (live) setOwn(c); }, () => { if (live) setOwn([]); });
    return () => { live = false; };
  }, [client, load, state.ready, state.titles, state.outline, revision]);
  const calls = given ?? own ?? [];
  return (
    <AreaSidebar label="Calls">
      {/* Calls gehört zu Calendar (13.12.2026): von hier zurück zu den Kalendern, wie Drive → Pages. */}
      <AreaSection label="Calendar">
        <BasedNavRow label="All calendars" icon={<Icon name="calendar" size={16} />} onClick={() => onNavigate({ name: "calendar" })} testID="calls-nav-calendar" />
      </AreaSection>
      <AreaSection label="Calls">
        {FILTERS.map((f) => (
          <BasedNavRow key={f.id} label={f.id === "all" ? "All calls" : f.label} icon={<Icon name={f.id === "voice" ? "mic" : "phone"} size={16} />}
            count={calls.filter((c) => matchesFilter(c, f.id)).length} current={filter === f.id}
            onClick={() => (onFilter ? onFilter(f.id) : onNavigate(f.id === "meetings" ? { name: "meetings" } : f.id === "voice" ? { name: "calls", voice: true } : { name: "calls" }))} testID={"calls-view-" + f.id} />
        ))}
      </AreaSection>
      {calls.length > 0 ? (
        <AreaSection label="Recent">
          {calls.slice(0, RECENT).map((c) => (
            <BasedNavRow key={c.id} label={c.title} icon={<Icon name={c.kind === "voiceNote" ? "mic" : "phone"} size={16} />} current={c.id === currentID}
              onClick={() => onNavigate({ name: "call", id: c.id })} />
          ))}
        </AreaSection>
      ) : null}
    </AreaSidebar>
  );
}
