// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite: die eine Liste (Elija 11.12.2026). Eine Auswahlliste mit Gruppen nach Zeit; die Liste ist ein einziger
// Tab-Stopp, die Auswahl wandert mit j/k bzw. ↑/↓ (Home.tsx hört auf die Tasten, auch ohne Fokus in der Liste).
// Klick wählt aus (Vorschau rechts), Doppelklick öffnet. Zeilen nach docs/design/elements.md („Listenzeile Home“).
import { homeItemTime, type HomeItem, type HomeItemKind, type HomeList as List } from "@based/brain/home";
import { useEffect, useRef } from "react";
import { Icon, type IconName } from "../icons.js";
import { objectAttr } from "../shell/objects.js";

const KIND_ICON: Record<HomeItemKind, IconName> = {
  approval: "perm", question: "ask", stale: "stop", running: "agent", due: "database", event: "calendar", finished: "agent", notification: "inbox",
};

export const KIND_LABEL: Record<HomeItemKind, string> = {
  approval: "Approval", question: "Question", stale: "Stopped run", running: "Running", due: "Due", event: "Event", finished: "Finished", notification: "Notification",
};

/** Das Ding hinter einer Zeile (für Rechtsklick und „Copy link“, shell/objects.ts). */
export function homeObject(it: HomeItem): string | undefined {
  if (it.pageID) return objectAttr("page", it.pageID);
  if (it.runID) return objectAttr("run", it.runID);
  if (it.projectID) return objectAttr("project", it.projectID);
  return undefined;
}

export const rowID = (key: string) => "home-row-" + key.replace(/[^a-zA-Z0-9_-]/g, "_");

interface Props {
  list: List;
  nowMs: number;
  selected: string | undefined;
  onSelect: (key: string) => void;
  onOpen: (item: HomeItem) => void;
}

export function HomeList({ list, nowMs, selected, onSelect, onOpen }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // Auswahl per Tastatur bleibt im Blick, ohne dass die Liste bei jedem Klick springt
  useEffect(() => {
    if (selected) ref.current?.querySelector(`#${CSS.escape(rowID(selected))}`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <div ref={ref} className="home-list" role="listbox" data-list-keys="open beside done" data-arrow-nav="off" tabIndex={0} aria-label="Needs your attention" data-testid="home-list"
      aria-activedescendant={selected ? rowID(selected) : undefined}>
      {list.groups.map((g) => (
        <div key={g.id} role="group" aria-labelledby={`home-group-${g.id}`} className="home-group" data-testid="home-group" data-group={g.id}>
          <div id={`home-group-${g.id}`} role="presentation" className="home-group-label t-meta">
            <span>{g.label}</span>
            <span className="home-group-count">{g.items.length}</span>
          </div>
          {g.items.map((it) => {
            const time = homeItemTime(it, nowMs);
            // Gescheiterte Läufe stehen unter „Finished“, sollen aber nicht wie erledigt aussehen.
            const failed = it.card?.state === "failed";
            return (
              <div key={it.key} id={rowID(it.key)} role="option" aria-selected={it.key === selected} className="home-row" data-testid="home-row" data-object={homeObject(it)}
                data-kind={it.kind} data-failed={failed ? "" : undefined} data-agent={it.agent ? "" : undefined} data-unseen={it.unseen ? "" : undefined} data-key={it.key}
                onClick={() => onSelect(it.key)} onDoubleClick={() => onOpen(it)}>
                <span className="home-row-icon" aria-hidden="true"><Icon name={failed ? "stop" : KIND_ICON[it.kind]} size={16} /></span>
                <span className="home-row-title" title={it.title}>{it.title}</span>
                {it.context ? <span className="home-row-context t-desc">{failed && it.context !== "Failed" ? `Failed · ${it.context}` : it.context}</span> : null}
                {time ? <span className="home-row-time t-meta">{time}</span> : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
