// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Connected“ an jedem Ding (Plan „Based benutzbar machen“, Etappe 4, 12.12.2026): was ein Ding nennt und was auf
// es zeigt, aus einer Quelle – der Fachlogik `domain.relationsOf` im Store-Worker (Relationen, Zuständige, Projekte,
// Läufe, Erwähnungen). Gruppiert nach Art, jede Zeile öffnet ihr Ding über dieselbe Adresse `based://<art>/<id>` und
// hat das Objektmenü der Art (data-object). Ersetzt eigene „Verbunden“-Listen der Bereiche.
import { objectLink } from "@based/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon, type IconName } from "../icons.js";
import { objectAttr } from "../shell/objects.js";
import { pushOpenLinks } from "../shell/openLinks.js";
import type { StoreClient } from "../worker/client.js";
import type { ConnectedItem } from "../worker/protocol.js";
import "./backlinks.css";

const ICON: Record<string, IconName> = {
  page: "page", task: "tasks", project: "board", person: "person", company: "buildings", call: "phone", file: "page", folder: "folder",
  agent: "agent", squad: "agent", run: "agent", routine: "sync", plan: "graph",
};
const GROUP: Record<string, string> = {
  page: "Pages", task: "Tasks", project: "Projects", person: "People", company: "Companies", call: "Calls", file: "Files", folder: "Folders",
  agent: "Agents", squad: "Squads", run: "Runs", routine: "Routines", plan: "Plans",
};
const ORDER = Object.keys(GROUP);

/** Wie die Kante heißt, in Worten („mentions this“, „Company“ für relation:Company). */
export function connectionLabel(c: ConnectedItem): string {
  if (c.label === "mention") return c.direction === "in" ? "Mentions this" : "Mentioned";
  if (c.label.startsWith("relation:")) return c.label.slice(9);
  return c.label.charAt(0).toUpperCase() + c.label.slice(1);
}

export function groupConnected(items: readonly ConnectedItem[]): Array<{ type: string; label: string; items: ConnectedItem[] }> {
  const by = new Map<string, ConnectedItem[]>();
  for (const c of items) by.set(c.type, [...(by.get(c.type) ?? []), c]);
  return [...by.entries()]
    .sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99))
    .map(([type, list]) => ({ type, label: GROUP[type] ?? type, items: list.sort((x, y) => x.title.localeCompare(y.title)) }));
}

export function Connected({ client, id, empty }: { client: StoreClient; id: string; empty?: string }) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const [items, setItems] = useState<ConnectedItem[]>();
  const loaded = useRef(false);
  // Neu, wenn sich Titel oder Struktur ändern (wie Backlinks), gebündelt statt bei jedem Tastendruck anderswo
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => void client.connected(id).then((r) => { loaded.current = true; if (alive) setItems(r); }, () => alive && setItems([])), loaded.current ? 800 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [client, id, state.titles, state.outline]);
  if (!items) return null;
  if (items.length === 0 && !empty) return null;
  return (
    <section className="backlinks-mentioned" aria-label="Connected" data-testid="connected">
      <h2 className="t-section">Connected</h2>
      {items.length === 0 ? <p className="t-desc">{empty}</p> : groupConnected(items).map((g) => (
        <div key={g.type} className="connected-group" role="group" aria-label={g.label}>
          <h3 className="t-meta backlinks-head">{g.label}</h3>
          <ul className="backlinks-list">
            {g.items.map((c) => (
              <li key={c.id}>
                <button type="button" className="backlink" data-object={objectAttr(c.type, c.id)} onClick={() => pushOpenLinks([objectLink({ type: c.type, id: c.id })])}>
                  <span className="backlink-icon" aria-hidden="true"><Icon name={ICON[c.type] ?? "link"} size={18} /></span>
                  <span className="backlink-title">{c.title}</span>
                  <span className="t-meta connected-label">{connectionLabel(c)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
