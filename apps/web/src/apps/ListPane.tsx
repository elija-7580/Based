// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Liste links in einer App: ihre gewählte Zeile bestimmt, was die Bausteine zeigen. Eine Stelle für den Fokus,
// Pfeile und j/k wandern, die Seite daneben folgt sofort.
import { titleOf, dbops, type Block, type Database, type DatabaseView, type WorkspaceStore } from "@based/core";
import { newRowValues } from "@based/database-ui";
import { VirtualList } from "@based/ui";
import { BasedField, BasedIconButton, BasedInlineName, BasedLinkRow } from "@based/ui/astryx";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../icons.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { nextRow } from "../shell/areaKeys.js";

export interface ListPaneProps {
  store: WorkspaceStore;
  db: Database;
  view: DatabaseView | undefined;
  rows: readonly Block[];
  search: string;
  onSearch: (q: string) => void;
  name: string;
  /** Gewählte Zeile; im schmalen Fenster keine. */
  rowID: string | undefined;
  readOnly: boolean;
  onPick: (id: string) => void;
  /** Schmales Fenster: die Pfeile wählen nur, Enter öffnet. */
  opens: boolean;
  adding: boolean;
  onAdding: (on: boolean) => void;
}

export function ListPane({ store, db, view, rows, search, onSearch, name, rowID, readOnly, onPick, opens, adding, onAdding }: ListPaneProps) {
  const base = useId();
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(32);
  const [cursor, setCursor] = useState<string>();
  useLayoutEffect(() => { const h = parseFloat(getComputedStyle(box.current!).getPropertyValue("--app-row")); if (h) setHeight(h); }, []);
  const marked = opens ? cursor : rowID;
  const at = rows.findIndex((r) => r.id === marked);
  const go = (key: string, typing: boolean): boolean => {
    const next = nextRow(key, at, rows.length, typing);
    if (next < 0) return false;
    const id = rows[next]!.id;
    if (opens) setCursor(id); else onPick(id);
    return true;
  };
  const add = (title: string) => {
    const id = dbops.addRow(store, db.id, { title: [{ t: title }], ...(view ? { values: newRowValues(db, view, undefined, null) } : {}) });
    if (!id) throw new Error("This entry could not be added.");
    onSearch("");
    onPick(id);
  };
  return (
    <section className="app-list" aria-label={name}>
      <div className="app-list-head">
        <BasedField type="search" label={`Search ${name}`} labelHidden placeholder={`Search ${name}`} value={search} onChange={onSearch}
          onKeyDown={(e) => {
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && go(e.key, true)) e.preventDefault();
            else if (e.key === "Enter" && marked) { e.preventDefault(); onPick(marked); box.current?.focus(); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onSearch(""); box.current?.focus(); }
          }} />
        {readOnly ? null : <BasedIconButton label={`Add to ${name}`} icon={<Icon name="plus" size={16} />} keys={ACTION_KEYS.create} onClick={() => onAdding(true)} />}
      </div>
      {adding ? <BasedInlineName label="Name" placeholder="Name" value="" onSave={add} onClose={() => onAdding(false)} /> : null}
      <div ref={box} className="app-list-rows" role="listbox" aria-label={name} tabIndex={0} data-list-keys="" data-arrow-nav="off" data-testid="app-list"
        {...(at >= 0 ? { "aria-activedescendant": `${base}-${at}` } : {})}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          if (e.key === "Enter" && marked) { e.preventDefault(); onPick(marked); } else if (go(e.key, false)) { e.preventDefault(); e.stopPropagation(); }
        }}>
        {rows.length ? <VirtualList count={rows.length} rowHeight={height} rowKey={(i) => rows[i]!.id} revealIndex={at} renderRow={(i) => {
          const r = rows[i]!;
          return <BasedLinkRow option id={`${base}-${i}`} selected={r.id === marked} label={titleOf(store, r.id) || "Untitled"} onClick={() => { setCursor(r.id); onPick(r.id); }} />;
        }} /> : search ? <p className="t-desc app-note">{`No entry matches “${search}”.`}</p> : opens ? <p className="t-desc app-note">{`Nothing in ${name} yet.`}</p> : null}
      </div>
    </section>
  );
}
