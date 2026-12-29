// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Personen oder Firmen wählen (28.12.2026). Regeln wie überall (elements.md, „Mehrfachauswahl“): Kästchen links,
// X, ⇧X und ⇧-Klick bis hierher, ⌘A alle, Esc hebt auf; die Aktionen stehen in der Leiste über der Liste.
// Gewählt ist nur, was die Liste gerade zeigt: Suche oder Filter nehmen Verborgenes aus der Auswahl.
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { BasedButton, BasedCheck, BasedIconButton, BasedMenu, BasedToolbar, type BasedMenuItem } from "@based/ui/astryx";
import { useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { Icon } from "../icons.js";
import { overlayOpen } from "../shell/areaKeys.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { toggleRows } from "../shell/batchSelection.js";
import { ownsPlainKeys } from "../shell/goKeys.js";

export interface PeopleSelection {
  ids: string[];
  has(id: string): boolean;
  /** Eine Zeile an- oder abwählen; `range`: von der zuletzt gewählten bis hierher. */
  toggle(id: string, range?: boolean): void;
  all(): void;
  clear(): void;
}

export function usePeopleSelection(order: readonly string[], root: RefObject<HTMLElement | null>, enabled: boolean): PeopleSelection {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | undefined>(undefined);
  const ids = useMemo(() => (enabled && picked.size ? order.filter((id) => picked.has(id)) : []), [order, picked, enabled]);
  const chosen = useMemo(() => new Set(ids), [ids]);
  const all = () => setPicked(new Set(order));
  const latest = useRef(all);
  latest.current = all;
  // ⌘A gehört in dieser Liste den Zeilen; in Feldern und Menüs bleibt es beim Text.
  const active = useContext(ActivePane);
  const on = enabled && active && order.length > 0;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "a" || e.defaultPrevented || !root.current || ownsPlainKeys(e.target) || overlayOpen()) return;
      e.preventDefault();
      latest.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [on, root]);
  return {
    ids, all,
    has: (id) => chosen.has(id),
    toggle: (id, range = false) => {
      setPicked(toggleRows([...order], chosen, id, range ? anchor.current : undefined));
      if (!range || !anchor.current || !order.includes(anchor.current)) anchor.current = id;
    },
    clear: () => { setPicked(new Set()); anchor.current = undefined; },
  };
}

/** Kästchen einer Zeile. Es liegt über der Kachel und erscheint unter dem Zeiger, beim Fokus und sobald etwas gewählt ist. */
export function RowCheck({ selection, id, label }: { selection: PeopleSelection; id: string; label: string }) {
  const range = (e: MouseEvent) => {
    if (!e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    selection.toggle(id, true);
  };
  return <span className="cust-pick" onClickCapture={range}><BasedCheck label={`Select ${label}`} labelHidden checked={selection.has(id)} onChange={() => selection.toggle(id)} /></span>;
}

/** Steht anstelle von Filter und Suche, solange etwas gewählt ist. */
export function SelectionBar({ count, archived, pipelines, onMail, onArchive, onMerge, onDelete, onClear }: {
  count: number; archived: boolean; pipelines: readonly BasedMenuItem[];
  onMail: () => void; onArchive: () => void; onMerge: () => void; onDelete: () => void; onClear: () => void;
}) {
  return (
    <BasedToolbar label="Selected people" className="based-tools cust-picked" testID="people-selected">
      <span className="t-label cust-picked-count" role="status">{count.toLocaleString("en-US")} selected</span>
      {/* Als Zeichen neben der Zahl: so bleiben die Aktionen auch bei 900 px in einer Zeile. */}
      <span className="cust-picked-clear"><BasedIconButton label="Clear selection" tooltip="Clear" keys="Esc" icon={<Icon name="close" size={16} />} onClick={onClear} /></span>
      <BasedButton label="Email" keys="M" onClick={onMail} />
      {archived ? null : <BasedMenu label="Add to pipeline" keys="P" variant="ghost" items={pipelines} />}
      {count > 1 ? <BasedButton label="Merge…" variant="ghost" onClick={onMerge} /> : null}
      <BasedButton label={archived ? "Restore" : "Archive"} keys={ACTION_KEYS.done} variant="ghost" onClick={onArchive} />
      <BasedButton label="Delete" keys={ACTION_KEYS.remove} variant="ghost" onClick={onDelete} />
    </BasedToolbar>
  );
}
