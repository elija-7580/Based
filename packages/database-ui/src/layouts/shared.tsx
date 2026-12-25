// BSD-155: Gemeinsames der Layouts: Zeilenmenü, neue Zeile (mit Gruppen- und Filterwerten), Gruppenkopf,
// Agent-Strich, Kartenfelder.
import { memo, useEffect, useState } from "react";
import {
  addRow, deleteRows, dependencyProperty, duplicateRow, isTaskTracker, propertyOf, repeatProperty, setTaskRepeat, setValue, pv, taskRepeat, TASK_REPEATS, valueCase, valueForGroup, visiblePropertyIDs,
  type Block, type Database, type DatabaseView, type PropertySchema, type PropertyValue, type RowGroup, type TaskRepeat,
} from "@based/core";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { CellView } from "../cells/CellView.js";
import { useDB } from "../context.js";
import { conditionOf, scoped } from "../logic/filters.js";
import { rowTitle } from "../logic/rowTitle.js";
import { Icon, MenuItem, MenuSeparator, OptionPill, Popover, type Anchor } from "../ui.js";

/** Werte einer neuen Zeile: Gruppe, in der sie entsteht, und eindeutige „ist“-Filter (damit sie sichtbar bleibt). */
export function newRowValues(db: Database, view: DatabaseView, groupProp: PropertySchema | undefined, groupID: string | null): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  const f = view.filter;
  if (f && f.combinator === "and") {
    for (const item of f.items) {
      const c = conditionOf(item);
      const p = c && propertyOf(db, c.propertyID);
      const v = valueCase(c?.value as never);
      if (!c || !p || !v || (c.op !== "equals" && c.op !== "contains")) continue;
      if ((p.type === "select" || p.type === "status") && v[0] === "options" && (v[1] as string[]).length === 1) out[p.id] = pv(p.type, (v[1] as string[])[0]);
      else if (p.type === "multiSelect" && v[0] === "options" && (v[1] as string[]).length >= 1) out[p.id] = pv("multiSelect", [(v[1] as string[])[0]]);
      else if (p.type === "checkbox" && v[0] === "bool") out[p.id] = pv("checkbox", v[1]);
      else if (["text", "url", "email", "phone"].includes(p.type) && v[0] === "text" && c.op === "equals") out[p.id] = pv(p.type, v[1]);
    }
  }
  if (groupProp && groupID !== null && groupProp.type !== "title") {
    const v = valueForGroup({ id: "", type: "page", parent: "", sk: "", createdAt: 0, updatedAt: 0 }, groupProp, undefined, groupID);
    if (v) out[groupProp.id] = v;
    else if (v === null) delete out[groupProp.id];
  }
  return out;
}

/** Property, nach der eine Ansicht gruppiert (auch die implizite Status-Gruppe eines Boards). */
export function groupProperty(db: Database, view: DatabaseView): PropertySchema | undefined {
  if (view.groupBy?.propertyID) return propertyOf(db, view.groupBy.propertyID);
  if (view.type === "board") return db.properties.find((p) => p.type === "status" || p.type === "select");
  return undefined;
}

export interface NoteAction { text: string; label: string; run: () => void }
/** Hinweis nach einer Geste am Telefon („Completed · Undo“): schwebt über der Leiste und geht nach einigen Sekunden von selbst. */
export function GestureNote({ note, onDone }: { note: NoteAction; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 6000);
    return () => clearTimeout(t);
  }, [note]);
  return (
    <div className="dbui-selection-bar dbui-note" role="status" data-testid="gesture-note">
      <span className="dbui-data">{note.text}</span>
      <BasedButton label={note.label} size="sm" variant="ghost" onClick={() => { note.run(); onDone(); }} />
    </div>
  );
}

/** Neue Zeile anlegen; gibt die ID zurück. */
export function useAddRow(view: DatabaseView) {
  const { store, db, scope, engine } = useDB();
  return (groupID: string | null, option?: { before: string } | { after: string } | { title: string }) => {
    const shown = scoped(view, scope);
    const id = addRow(store, db.id, { values: newRowValues(db, shown, groupProperty(db, view), groupID),
      ...(option && ("title" in option ? option : { position: option })) });
    if (id) engine.keep(shown, id);
    return id;
  };
}

/** Unterseite „Repeat“ des Zeilenmenüs (keine Kennung eines Feldes). */
const REPEAT_SUB = "@repeat";

// Elija 15.12.2026 (Bedienung): Rechtsklick auf eine Zeile öffnet überall dieses Menü (auch in der Tabelle). Wie in
// Linear und Notion setzt man dort Status, Priorität und andere Auswahl-Felder direkt, ohne die Zelle zu treffen –
// Unterseite im selben Menü (Pfeil, „Back“), höchstens vier Felder, die Reihenfolge der Datenbank.
export function RowMenu({ row, anchor, onClose }: { row: Block; anchor: Anchor; onClose: () => void }) {
  const { store, db, onOpenPage, locked, rowActions } = useDB();
  const shared = rowActions?.menu?.(row.id) ?? [];
  const [sub, setSub] = useState<string | undefined>(undefined);
  // Abnahme 22.12.2026: Aufgaben wiederholen sich (Daily … Yearly). Das Feld „Repeat“ entsteht erst beim ersten Setzen,
  // deshalb steht der Eintrag in Aufgaben-Trackern immer hier – nicht erst, wenn es das Feld gibt.
  const repeats = !locked && isTaskTracker(store.blocks.get(db.blockID));
  const repeatID = repeats ? repeatProperty(db)?.id : undefined;
  const pickable = locked ? [] : db.properties.filter((p) => p.id !== repeatID && (p.type === "status" || p.type === "select") && (p.options?.length ?? 0) > 0).slice(0, 4);
  const currentOf = (p: PropertySchema) => {
    const c = valueCase(row.values?.[p.id]);
    return c && (c[0] === "select" || c[0] === "status") ? c[1] as string : undefined;
  };
  // Abnahme 22.12.2026: Eine Abhängigkeit ließ sich im Gantt ziehen, aber dort nicht wieder lösen (nur über das Feld
  // „Blocked by“ in der geöffneten Aufgabe). Das Menü der wartenden Zeile nennt jede Aufgabe, auf die sie wartet.
  const dep = locked ? undefined : dependencyProperty(db);
  const depCase = dep ? valueCase(row.values?.[dep.id]) : undefined;
  const waitsFor = depCase?.[0] === "relation" && Array.isArray(depCase[1]) ? (depCase[1] as string[]).filter((id) => store.blocks.has(id)) : [];
  if (repeats && sub === REPEAT_SUB) {
    const cur = taskRepeat(row, db);
    const pick = (rule: TaskRepeat | undefined) => { setTaskRepeat(store, row.id, rule); onClose(); };
    return (
      <Popover anchor={anchor} onClose={onClose} role="menu" label="Set Repeat">
        <MenuItem icon={<Icon name="chevronLeft" />} label="Back from Repeat" onClick={() => setSub(undefined)}>Repeat</MenuItem>
        <MenuSeparator />
        <MenuItem selected={!cur} testID="row-repeat-never" onClick={() => pick(undefined)}>Never</MenuItem>
        {TASK_REPEATS.map((r) => <MenuItem key={r} selected={r === cur} testID={`row-repeat-${r.toLowerCase()}`} onClick={() => pick(r)}>{r}</MenuItem>)}
      </Popover>
    );
  }
  const open = sub ? pickable.find((p) => p.id === sub) : undefined;
  if (open) {
    const cur = currentOf(open);
    return (
      <Popover anchor={anchor} onClose={onClose} role="menu" label={`Set ${open.name}`}>
        <MenuItem icon={<Icon name="chevronLeft" />} label={`Back from ${open.name}`} onClick={() => setSub(undefined)}>{open.name}</MenuItem>
        <MenuSeparator />
        {(open.options ?? []).map((o) => (
          <MenuItem key={o.id} selected={o.id === cur} testID={`row-set-${o.id}`}
            onClick={() => { setValue(store, row.id, open.id, o.id === cur ? null : pv(open.type, o.id)); onClose(); }}>
            <OptionPill name={o.name} color={o.color} of={open} />
          </MenuItem>
        ))}
      </Popover>
    );
  }
  return (
    <Popover anchor={anchor} onClose={onClose} role="menu" label="Row actions">
      {onOpenPage && <MenuItem icon={<Icon name="open" />} onClick={() => { onClose(); onOpenPage(row.id); }}>Open</MenuItem>}
      {pickable.map((p) => {
        const cur = p.options?.find((o) => o.id === currentOf(p));
        return <MenuItem key={p.id} more hint={cur?.name ?? "Empty"} testID={`row-prop-${p.id}`} onClick={() => setSub(p.id)}>{p.name}</MenuItem>;
      })}
      {repeats && <MenuItem more hint={taskRepeat(row, db) ?? "Never"} testID="row-repeat" onClick={() => setSub(REPEAT_SUB)}>Repeat</MenuItem>}
      {dep && waitsFor.slice(0, 4).map((id) => (
        <MenuItem key={"dep-" + id} testID="row-unblock"
          onClick={() => { const rest = waitsFor.filter((x) => x !== id); setValue(store, row.id, dep.id, rest.length ? pv("relation", rest) : null); onClose(); }}>
          {`Stop waiting for “${rowTitle(store.blocks.get(id)!)}”`}
        </MenuItem>
      ))}
      {shared.length > 0 && <MenuSeparator />}
      {shared.map((a) => <MenuItem key={a.label} onClick={() => { onClose(); a.run(); }}>{a.label}</MenuItem>)}
      {!locked && (
        <>
          <MenuItem icon={<Icon name="copy" />} onClick={() => { duplicateRow(store, row.id); onClose(); }}>Duplicate</MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Icon name="trash" />} danger onClick={() => { deleteRows(store, [row.id]); onClose(); }} testID="row-delete">Delete</MenuItem>
        </>
      )}
    </Popover>
  );
}

/** Kopf einer Gruppe (Tabelle, Liste, Galerie): Auf/Zu, Name (Status mit Kreis), Anzahl, „+“ für eine Zeile in dieser Gruppe. */
export function GroupHeader({ group, prop, collapsed, onToggle, onAdd, drop }: { group: RowGroup; prop: PropertySchema | undefined; collapsed: boolean; onToggle: () => void; onAdd?: (() => void) | undefined; drop?: string | undefined }) {
  const { store, onOpenPage } = useDB();
  const isOption = prop && ["select", "status", "multiSelect"].includes(prop.type) && group.id !== "";
  // Gruppe = eine verknüpfte Seite (z. B. PARA-Projekt): Icon der Seite und Name als Link, wie Notion.
  const page = group.pageID ? store.blocks.get(group.pageID) : undefined;
  const icon = page?.props?.icon;
  const emoji = typeof icon === "string" ? icon : (icon as { emoji?: string } | undefined)?.emoji;
  return (
    <div className="dbui-group-head" role="row" aria-expanded={!collapsed} data-group-head={group.id} data-drop={drop}>
      {/* BSD-444: Inhalt in einer Zelle (display: contents), damit role=row nur Zellen enthält */}
      <div className="dbui-contents" role="gridcell">
      <button type="button" className="dbui-icon-btn dbui-group-toggle" aria-label={`${collapsed ? "Expand" : "Collapse"} ${group.title}`} onClick={onToggle}>
        <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={14} />
      </button>
      {isOption ? <OptionPill name={group.title} color={group.color} of={prop} />
        : page && onOpenPage ? (
          <span className="dbui-group-page">
            <BasedButton variant="ghost" size="sm" label={group.title} ariaLabel={`Open ${group.title}`} onClick={() => onOpenPage(page.id)}
              icon={<span className="dbui-group-icon" aria-hidden>{emoji ?? <Icon name="file" size={16} />}</span>} />
          </span>
        ) : <span className="dbui-group-title">{group.title}</span>}
      <span className="dbui-count">{group.rows.length}</span>
      {onAdd && <span className="dbui-group-add"><BasedIconButton label={`New in ${group.title}`} size="sm" icon={<Icon name="plus" size={14} />} onClick={onAdd} /></span>}
      </div>
    </div>
  );
}

/** Der Kreis vor dem Namen einer Aufgabe öffnet nur ihren Status – ein Klick, ohne den Umweg über das Zeilenmenü. */
export function StatusMenu({ row, prop, anchor, onClose }: { row: Block; prop: PropertySchema; anchor: Anchor; onClose: () => void }) {
  const { store } = useDB();
  const cur = valueCase(row.values?.[prop.id])?.[1];
  return (
    <Popover anchor={anchor} onClose={onClose} role="menu" label={`Set ${prop.name}`}>
      {(prop.options ?? []).map((o) => (
        <MenuItem key={o.id} selected={o.id === cur} testID={`row-set-${o.id}`} onClick={() => { setValue(store, row.id, prop.id, pv("status", o.id)); onClose(); }}>
          <OptionPill name={o.name} color={o.color} of={prop} />
        </MenuItem>
      ))}
    </Popover>
  );
}

/** Kartenfelder (Board, Galerie): sichtbare Properties außer Titel, nur nicht-leere. */
export function cardProperties(view: DatabaseView, db: Database): PropertySchema[] {
  return visiblePropertyIDs(view, db).flatMap((id) => {
    const p = propertyOf(db, id);
    return p && p.type !== "title" ? [p] : [];
  });
}

export function hasValue(row: Block, p: PropertySchema): boolean {
  if (["formula", "rollup", "createdTime", "lastEditedTime", "createdBy", "lastEditedBy", "button"].includes(p.type)) return true;
  return row.values?.[p.id] !== undefined;
}

/** Inhalt einer Karte: Titel und Felder; Klick auf den Titel öffnet die Seite. */
export const CardBody = memo(function CardBody({ row, props, onEditTitle }: { row: Block; props: PropertySchema[]; onEditTitle?: () => void }) {
  const { store, db, onOpenPage, locked } = useDB();
  const title = propertyOf(db, "title") ?? db.properties.find((p) => p.type === "title")!;
  return (
    <>
      <div className="dbui-card-title">
        <button type="button" className="dbui-card-open" onClick={() => (onOpenPage ? onOpenPage(row.id) : !locked && onEditTitle?.())} onDoubleClick={() => !locked && onEditTitle?.()}>
          <CellView row={row} prop={title} wrap />
        </button>
      </div>
      {props.filter((p) => hasValue(row, p)).map((p) => (
        <div key={p.id} className="dbui-card-field" title={p.name}>
          <CellView row={row} prop={p} compact onToggleCheckbox={() => {
            const c = valueCase(row.values?.[p.id]);
            setValue(store, row.id, p.id, pv("checkbox", !(c?.[0] === "checkbox" && c[1] === true)));
          }} />
        </div>
      ))}
    </>
  );
});

/** Zustand „welche Zeile hat ein offenes Menü“. */
export function useRowMenu() {
  const [menu, setMenu] = useState<{ rowID: string; anchor: Anchor } | null>(null);
  return [menu, setMenu] as const;
}

/** Warum keine Zeile da ist: die Suche, ein Filter oder weil es noch keine gibt. */
export const noRows = (noun: readonly [string, string] | undefined, search: string | undefined, filtered: boolean): string =>
  `No ${noun?.[1] ?? "pages"} ${search?.trim() ? `match “${search.trim()}”` : filtered ? "match the filters" : "yet"}.`;

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <div className="dbui-empty" role="status">{children}</div>;
}
