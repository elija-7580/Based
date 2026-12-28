// Property-Liste einer Zeile (Seitenkopf im Peek): Name links, Wert rechts; Klick öffnet den Zellen-Editor.
// Läuft im DBContext der Datenbank.
import { useId, useState } from "react";
import { pv, RUN_ROW_PROPERTIES, setValue, valueCase, type Block, type PropertySchema } from "@based/core";
import { CellEditor } from "./cells/CellEditor.js";
import { canEdit as editable, isAppProperty } from "./logic/appRows.js";
import { CellView } from "./cells/CellView.js";
import { useDB } from "./context.js";
import { Icon, PROPERTY_ICONS } from "./ui.js";

const COMPUTED = new Set(["formula", "rollup", "createdTime", "lastEditedTime", "createdBy", "lastEditedBy", "uniqueID"]);

function isEmptyCell(row: Block, p: PropertySchema): boolean {
  if (COMPUTED.has(p.type) || p.type === "checkbox") return false;
  const c = valueCase(row.values?.[p.id]);
  if (!c) return true;
  return Array.isArray(c[1]) ? c[1].length === 0 : c[1] === "";
}

export function RowProperties({ rowID }: { rowID: string }) {
  const prefix = useId();
  const { store, db, engine, locked } = useDB();
  const row = store.blocks.get(rowID);
  const [editing, setEditing] = useState<{ rowID: string; propID: string; anchor: HTMLElement } | null>(null);
  // Vor/Zurück im Peek zeigt eine andere Zeile in denselben Feldern: ein offenes Feld gehört zur vorigen.
  if (editing && editing.rowID !== rowID) setEditing(null);
  if (!row) return null;
  const props = db.properties.filter((p) => p.type !== "title" && p.type !== "button" && p.type !== "verification"
    // Lauf eines Agenten: steht das Ergebnis auf der Seite, wäre die Kurzfassung hier dasselbe noch einmal.
    && !(p.id === RUN_ROW_PROPERTIES.summary && row.props?.runResult !== undefined && isAppProperty(store, db, p.id)));
  const editingProp = editing ? props.find((p) => p.id === editing.propID) : undefined;
  // Eine automatisch zugeordnete Seite steht nicht in der Zeile, zu sehen ist sie trotzdem.
  const matched = (p: PropertySchema) => { const v = p.type === "relation" && p.relation?.rowMatch ? engine.value(row, p, db) : undefined; return v?.t === "list" && v.v.length > 0; };
  const toggle = (p: PropertySchema) => {
    const c = valueCase(row.values?.[p.id]);
    setValue(store, row.id, p.id, pv("checkbox", !(c?.[0] === "checkbox" && c[1] === true)));
  };
  return (
    <div className="dbui-rowprops" role="list" aria-label="Properties" data-testid="row-properties">
      {props.map((p, index) => {
        const id = prefix + "-" + index;
        const canEdit = !locked && p.type !== "checkbox" && editable(store, db, p);
        const open = (el: HTMLElement) => setEditing({ rowID, propID: p.id, anchor: el });
        return (
          <div key={p.id} className="dbui-rowprop" role="listitem">
            <span className="dbui-rowprop-name" title={p.description ?? p.name}><Icon name={PROPERTY_ICONS[p.type] ?? "text"} size={14} /><span id={id + "-name"} className="dbui-clip">{p.name}</span></span>
            {canEdit && <span hidden id={id + "-action"}>Edit</span>}
            <div className={"dbui-rowprop-value" + (canEdit ? " editable" : "")} {...(canEdit ? {
              role: "button", tabIndex: 0, id, "aria-labelledby": `${id}-action ${id}-name ${id}`,
              onClick: (e: React.MouseEvent<HTMLElement>) => { if (!(e.target as HTMLElement).closest("a")) open(e.currentTarget); },
              onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(e.currentTarget); } },
            } : {})}>
              {isEmptyCell(row, p) && !matched(p)
                ? <span className="dbui-hint">Empty</span>
                : <CellView row={row} prop={p} wrap {...(!locked && p.type === "checkbox" && !isAppProperty(store, db, p.id) ? { onToggleCheckbox: () => toggle(p) } : {})} />}
            </div>
          </div>
        );
      })}
      {editing?.rowID === rowID && editingProp && <CellEditor row={row} prop={editingProp} anchor={editing.anchor} onClose={() => setEditing(null)} />}
    </div>
  );
}
