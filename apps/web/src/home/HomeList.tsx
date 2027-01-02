// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite: die eine Liste (Elija 11.12.2026). Eine Auswahlliste mit Gruppen nach Zeit; die Liste ist ein einziger
// Tab-Stopp, die Auswahl wandert mit j/k bzw. ↑/↓ (Home.tsx hört auf die Tasten, auch ohne Fokus in der Liste).
// Klick wählt aus (Vorschau rechts), Doppelklick öffnet. Zeilen nach docs/design/elements.md („Listenzeile Home“).
import { sameJSON } from "@based/core";
import { homeItemTime, type HomeItem, type HomeItemKind, type HomeList as List } from "@based/brain/home";
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StatusCircle, useFirstRows } from "@based/ui";
import { BasedListRow } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import { MAIL_REVIEW } from "./today.js";
import { objectAttr } from "../shell/objects.js";

const KIND_ICON: Record<HomeItemKind, IconName> = {
  approval: "perm", question: "ask", stale: "stop", running: "agent", queued: "agent", due: "tasks", event: "calendar", finished: "agent", notification: "inbox", more: "chevron",
};

export const KIND_LABEL: Record<HomeItemKind, string> = {
  approval: "Approval", question: "Question", stale: "Stopped run", running: "Running", queued: "Queued", due: "Due", event: "Event", finished: "Finished", notification: "Notification", more: "More",
};

/** Das Ding hinter einer Zeile (für Rechtsklick und „Copy link“, shell/objects.ts). */
export function homeObject(it: HomeItem): string | undefined {
  if (it.pageID) return objectAttr("page", it.pageID);
  if (it.runID) return objectAttr("run", it.runID);
  if (it.projectID) return objectAttr("project", it.projectID);
  return undefined;
}

/** Aufgaben gleichen Namens aus verschiedenen Datenbanken: nur bei ihnen steht die Quelle auch in der schmalen Agenda. */
export function sameNamed(items: readonly HomeItem[]): ReadonlySet<string> {
  const first = new Map<string, string | undefined>(), twice = new Set<string>();
  for (const { kind, title, context } of items) {
    if (kind !== "due") continue;
    if (!first.has(title)) first.set(title, context);
    else if (first.get(title) !== context) twice.add(title);
  }
  return twice;
}

export const rowID = (key: string) => "home-row-" + key.replace(/[^a-zA-Z0-9_-]/g, "_");

interface Props {
  list: List;
  nowMs: number;
  since?: number | undefined;
  selected: string | undefined;
  /** Mehrfachauswahl (24.12.2026): Shift-Klick wählt von der gewählten Zeile bis hierher, ⌘/Strg-Klick einzeln dazu (Tasten in Home.tsx). */
  picked?: ReadonlySet<string> | undefined;
  onPick?: ((key: string, how: "range" | "toggle") => void) | undefined;
  desktop: boolean;
  /** Gruppen, die schon links auf der Fläche stehen (Needs you, laufende Schritte im Projektbaum). */
  elsewhere?: ReadonlySet<string> | undefined;
  onSelect: (key: string) => void;
  onOpen: (item: HomeItem) => void;
}

interface RowActions { click: (it: HomeItem, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void; open: (it: HomeItem) => void }
interface RowProps { act: { readonly current: RowActions }; it: HomeItem; time: string | undefined; late: boolean; twin: boolean; fresh: boolean; selected: boolean; picked: boolean; cursor: boolean }

/** Die Liste entsteht mit jedem Tick der Uhr neu (jede Sekunde, solange ein Agent arbeitet), meist mit denselben Zeilen. */
const sameRow = (a: RowProps, b: RowProps) => (Object.keys(b) as (keyof RowProps)[]).every((k) => (k === "it" ? sameJSON(a.it, b.it) : Object.is(a[k], b[k])));

const HomeRow = memo(function HomeRow({ act, it, time, late, twin, fresh, selected, picked, cursor }: RowProps) {
  const mail = it.key === MAIL_REVIEW;
  const more = it.kind === "more";
  // Gescheiterte Läufe stehen unter „Finished“, sollen aber nicht wie erledigt aussehen.
  const failed = it.card?.state === "failed";
  const detail = failed && it.context !== "Failed" ? ["Failed", it.context].filter(Boolean).join(" · ") : it.context;
  return (
    <BasedListRow id={rowID(it.key)} option selected={selected} className="home-row" testID={mail ? "home-review-replies" : more ? "home-more" : "home-row"} title={it.title}
      {...(mail ? { tabIndex: -1 as const } : {})}
      icon={it.kind === "due" ? <StatusCircle state="open" size={16} /> : <Icon name={mail ? "mail" : failed ? "stop" : more && it.expanded ? "up" : KIND_ICON[it.kind]} size={16} />} iconTone={failed ? "danger" : it.kind === "approval" || it.kind === "question" ? "ink" : "muted"}
      description={fresh ? [detail, "Since last visit"].filter(Boolean).join(" · ") : detail}
      {...(time ? { meta: time, metaTone: late ? "strong" as const : "muted" as const } : {})}
      agent={!!it.agent} unread={!!it.unseen}
      data={{ picked: picked ? "" : undefined, cursor: cursor ? "" : undefined, object: homeObject(it), kind: it.kind, source: twin ? "" : undefined, failed: failed ? "" : undefined, unseen: it.unseen ? "" : undefined, key: it.key }}
      onClick={(e) => act.current.click(it, e)} onDoubleClick={(e) => { if (!mail && !more && !e.shiftKey && !e.metaKey && !e.ctrlKey) act.current.open(it); }} />
  );
}, sameRow);

export function HomeList({ list, nowMs, since, selected, picked, onPick, desktop, elsewhere, onSelect, onOpen }: Props) {
  const listID = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<string>();
  const track = () => {
    const host = ref.current;
    if (!desktop || !host || selected || document.activeElement !== host) return;
    const { top, bottom } = host.getBoundingClientRect();
    const rows = host.getElementsByClassName("home-row");
    let low = 0, high = rows.length;
    while (low < high) {
      const i = (low + high) >>> 1;
      const el = rows[i]!;
      const label = el.parentElement?.firstElementChild?.getBoundingClientRect();
      if (el.getBoundingClientRect().top < Math.max(top, label?.bottom ?? top)) low = i + 1;
      else high = i;
    }
    const hit = rows[low] as HTMLElement | undefined;
    const row = hit && hit.getBoundingClientRect().bottom <= bottom ? hit : undefined;
    if (row?.dataset.key !== cursor) setCursor(row?.dataset.key);
  };
  useLayoutEffect(track);
  const twins = useMemo(() => sameNamed(list.items), [list]);
  const active = selected ?? (desktop ? cursor : undefined);
  // Auswahl per Tastatur bleibt im Blick, ohne dass die Liste bei jedem Klick springt
  useEffect(() => {
    const host = ref.current;
    if (!selected || !host) return;
    const reveal = () => host.querySelector(`#${CSS.escape(rowID(selected))}`)?.scrollIntoView({ block: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(host);
    return () => observer.disconnect();
  }, [selected]);
  const shown = list.groups.filter((g) => !elsewhere?.has(g.id));
  // Keine Zeile ist niedriger als 26 px: was unter das Fenster fällt, kommt nach dem ersten Bild, bis dahin hält eine Fläche den Platz.
  const total = shown.reduce((n, g) => n + g.items.length, 0);
  const first = useFirstRows(total, 26, !!selected);
  let left = first;
  const isSelected = (key: string) => key === selected || !!picked?.has(key);
  const act = useRef<RowActions>(undefined!);
  act.current = {
    click: (it, e) => {
      const mail = it.key === MAIL_REVIEW;
      if (desktop) ref.current?.focus({ preventScroll: true });
      // „… more to-dos in pages“ klappt auf, statt eine Vorschau zu öffnen
      if (it.kind === "more") { onOpen(it); return; }
      if (onPick && !mail && (e.shiftKey || e.metaKey || e.ctrlKey)) {
        // Shift-Klick markiert sonst den Text zwischen den beiden Zeilen
        getSelection()?.removeAllRanges();
        onPick(it.key, e.shiftKey ? "range" : "toggle");
        return;
      }
      onSelect(it.key);
      if (mail) onOpen(it);
    },
    open: onOpen,
  };
  return (
    <div ref={ref} className="home-list" data-has-selected={shown.some((g) => g.items.some((it) => isSelected(it.key))) ? "" : undefined} role="listbox" data-list-keys="open beside done" data-arrow-nav="off" tabIndex={0} aria-multiselectable={onPick ? true : undefined} aria-label="Needs your attention" data-testid="home-list"
      onScroll={track} onFocus={track} aria-activedescendant={active ? rowID(active) : undefined}>
      {shown.map((g, index) => {
        // A date can have separate schedule and task sections, even in two panes at once.
        const heading = `${listID}-group-${index}`;
        const items = left < g.items.length ? g.items.slice(0, left) : g.items;
        left -= items.length;
        return items.length || !g.items.length ? <div key={g.id + ":" + g.label} role="group" aria-labelledby={heading} className="home-group" data-testid="home-group" data-group={g.id}>
          <div id={heading} role="presentation" className="home-group-label t-meta">
            <span>{g.label}</span>
            {/* Eine Zahl nur, wenn hier nicht alles steht, was es gibt. */}
            {g.cut && !g.items.some((it) => it.kind === "more") ? <span className="home-group-count">{g.items.length}+</span> : null}
          </div>
          {items.map((it) => {
            const time = it.key === MAIL_REVIEW ? "Review" : it.kind === "more" ? undefined : homeItemTime(it, nowMs, true);
            return <HomeRow key={it.key} act={act} it={it} time={time} late={g.id === "overdue"} twin={it.kind === "due" && twins.has(it.title)} fresh={it.kind === "finished" && since !== undefined && it.atMs > since}
              selected={isSelected(it.key)} picked={!!picked?.has(it.key)} cursor={active === it.key && !selected} />;
          })}
        </div> : null;
      })}
      {first < total ? <div aria-hidden="true" style={{ height: `calc(var(--control-md) * ${total - first})` }} /> : null}
    </div>
  );
}
