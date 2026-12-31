// BSD-155: Sortierung einer Ansicht (mehrere Regeln, Reihenfolge, auf-/absteigend). Schreibt über setSorts.
import { setSorts, type DatabaseView } from "@based/core";
import { useLayoutEffect, useRef, useState } from "react";
import { useDB } from "../context.js";
import { Icon, Popover, type Anchor } from "../ui.js";
import { focusAdjacentRule, focusRule, PropertyPicker } from "./PropertyPicker.js";

export function SortEditor({ view, anchor, onClose }: { view: DatabaseView; anchor: Anchor; onClose: () => void }) {
  const { store, db } = useDB();
  const sorts = view.sorts ?? [];
  const save = (next: typeof sorts) => setSorts(store, view.id, next);
  const free = db.properties.filter((p) => p.type !== "button" && !sorts.some((s) => s.propertyID === p.id));
  const [adding, setAdding] = useState(false);
  const picking = adding || sorts.length === 0;
  const added = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (!picking && added.current) { added.current = false; focusRule(body.current, "[aria-label=Direction]"); } }, [picking]);
  if (picking) return (
    <Popover anchor={anchor} onClose={onClose} label="Sorts" layoutKey="pick">
      <PropertyPicker title="Sort by" properties={free} onPick={(p) => { added.current = true; save([...sorts, { propertyID: p.id, ascending: true }]); setAdding(false); }} />
    </Popover>
  );
  return (
    <Popover anchor={anchor} onClose={onClose} className="dbui-sort-editor" label="Sorts" layoutKey={sorts.length}>
      <div className="dbui-filter-group" ref={body}>
      {sorts.map((s, i) => (
        <div key={s.propertyID} className="dbui-filter-row" data-testid="sort-rule">
          <div className="dbui-reorder">
            {([["Move up", "arrowUp", i - 1], ["Move down", "arrowDown", i + 1]] as const).map(([label, icon, to]) => (
              <button key={label} type="button" className="dbui-icon-btn" aria-label={label} disabled={!sorts[to]} onClick={() => { const l = [...sorts]; l[i] = sorts[to]!; l[to] = s; save(l); }}><Icon name={icon} size={12} /></button>
            ))}
          </div>
          <select className="dbui-select" aria-label="Sort property" data-tip={db.properties.find(p => p.id === s.propertyID)?.name} value={s.propertyID} onChange={(e) => save(sorts.map((x, j) => (j === i ? { ...x, propertyID: e.target.value } : x)))}>
            {db.properties.filter((p) => p.id === s.propertyID || free.includes(p)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {!db.properties.some((p) => p.id === s.propertyID) && <option value={s.propertyID}>Deleted property</option>}
          </select>
          <select className="dbui-select" aria-label="Direction" value={s.ascending ? "asc" : "desc"} onChange={(e) => save(sorts.map((x, j) => (j === i ? { ...x, ascending: e.target.value === "asc" } : x)))}>
            <option value="asc">Ascending</option><option value="desc">Descending</option>
          </select>
          <button type="button" className="dbui-icon-btn" aria-label="Remove sort" onClick={(e) => { focusAdjacentRule(e.currentTarget); save(sorts.filter((_, j) => j !== i)); }}><Icon name="trash" size={14} /></button>
        </div>
      ))}
      <div className="dbui-row-actions">
        {free.length > 0 && <button type="button" className="dbui-btn ghost" onClick={() => setAdding(true)}><Icon name="plus" size={14} />Add sort</button>}
        <button type="button" className="dbui-btn ghost danger" onClick={() => { save([]); onClose(); }}>{sorts.length > 1 ? "Delete all sorts" : "Delete sort"}</button>
      </div>
      </div>
    </Popover>
  );
}
