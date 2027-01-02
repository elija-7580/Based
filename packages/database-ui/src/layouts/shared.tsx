// BSD-155: Gemeinsames der Layouts: Zeilenmenü, neue Zeile (mit Gruppen- und Filterwerten), Gruppenkopf,
// Agent-Strich, Kartenfelder.
import { memo, useContext, useEffect, useLayoutEffect, useState, type MouseEvent, type RefObject } from "react";
import {
  addRow, deleteRows, duplicateRow, propertyOf, setTaskRepeat, setValue, sortByHand, pv, TASK_REPEATS, valueCase, valueForGroup, visiblePropertyIDs, withRowContents,
  type Block, type Database, type DatabaseView, type PropertySchema, type PropertyValue, type QueryResult, type RowGroup, type TaskRepeat, type WorkspaceStore,
} from "@based/core";
import { hasAppRows } from "../logic/appRows.js";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { CellView } from "../cells/CellView.js";
import { ClearSearch, OwnFilters, RowNoun, useDB } from "../context.js";
import { conditionOf, scoped } from "../logic/filters.js";
import { pickOption, rowCommands, stopWaiting } from "../logic/rowCommands.js";
import { cellOf, laneProperty } from "../logic/lanes.js";
import { rowTitle } from "../logic/rowTitle.js";
import { Icon, MenuItem, MenuSeparator, OptionPill, Popover, type Anchor } from "../ui.js";

/** Werte einer neuen Zeile: Gruppe, in der sie entsteht, und eindeutige „ist“-Filter (damit sie sichtbar bleibt). */
export function newRowValues(db: Database, view: DatabaseView, groupProp: PropertySchema | undefined, groupID: string | null, lane?: { propertyID: string; id: string }): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  const f = view.filter;
  if (f && f.combinator === "and") {
    for (const item of f.items) {
      const c = conditionOf(item);
      const p = c && propertyOf(db, c.propertyID);
      const v = valueCase(c?.value as never);
      if (!c || !p || !v || (c.op !== "equals" && c.op !== "contains")) continue;
      if ((p.type === "select" || p.type === "status") && v[0] === "options" && (v[1] as string[]).length === 1) out[p.id] = pv(p.type, (v[1] as string[])[0]);
      else if (p.type === "multiSelect" && v[0] === "options" && (v[1] as string[]).length >= 1) {
        // „enthält A“ und „enthält B“: Die neue Zeile braucht beide. Eine Bedingung mit mehreren Werten ist mit einem erfüllt.
        const wanted = v[1] as string[], have = (valueCase(out[p.id])?.[1] as string[] | undefined) ?? [];
        if (!wanted.some((id) => have.includes(id))) out[p.id] = pv("multiSelect", [...have, wanted[0]!]);
      }
      // „Company contains Acme“ (auch die gewählte Firma einer App): die neue Zeile gehört dazu, sonst verschwände sie sofort.
      else if (p.type === "relation" && v[0] === "options" && (v[1] as string[]).length >= 1) {
        const have = (valueCase(out[p.id])?.[1] as string[] | undefined) ?? [], first = (v[1] as string[])[0]!;
        if (!have.length || (!p.relation?.limitOne && !have.includes(first))) out[p.id] = pv("relation", [...have, first]);
      }
      else if (p.type === "checkbox" && v[0] === "bool") out[p.id] = pv("checkbox", v[1]);
      else if (["text", "url", "email", "phone"].includes(p.type) && v[0] === "text" && c.op === "equals") out[p.id] = pv(p.type, v[1]);
    }
  }
  // In einer Bahn des Boards gilt deren Wert zusätzlich zu dem der Spalte (jede Art, nach der Bahnen gehen).
  for (const [p, id] of [[groupProp, groupID], [lane && propertyOf(db, lane.propertyID), lane?.id ?? null]] as const) {
    if (!p || id === null || p.type === "title") continue;
    const v = valueForGroup({ id: "", type: "page", parent: "", sk: "", createdAt: 0, updatedAt: 0 }, p, undefined, id);
    if (v) out[p.id] = v;
    else if (v === null) delete out[p.id];
  }
  return out;
}

/** Property, nach der eine Ansicht gruppiert (auch die implizite Status-Gruppe eines Boards). */
export function groupProperty(db: Database, view: DatabaseView): PropertySchema | undefined {
  if (view.groupBy?.propertyID) return propertyOf(db, view.groupBy.propertyID);
  if (view.type === "board") return db.properties.find((p) => p.type === "status" || p.type === "select");
  return undefined;
}

/** Wonach sich gruppieren lässt: im Browser unter „Group by“, in der iPhone-App an einem Board ohne Gruppe. */
export const groupable = (db: Database) => db.properties.filter((p) => !["button", "files", "relation", "rollup", "formula"].includes(p.type));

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

/** Die Sortierung der Ansicht bestimmt den Platz. Statt still zurückzuspringen, sagt die Liste das und bietet den Wechsel an. */
export function sortedNote(store: WorkspaceStore, db: Database, view: DatabaseView, result: QueryResult, rowID: string, drop: { rowID?: string; side?: "before" | "after" }): NoteAction {
  const by = view.sorts!.map((s) => propertyOf(db, s.propertyID)?.name).filter(Boolean).join(" and ");
  return { text: by ? `Sorted by ${by}` : "This view is sorted", label: "Sort by hand", run: () => {
    const order = result.rows.map((r) => r.id).filter((id) => id !== rowID);
    const at = order.indexOf(drop.rowID!);
    if (at < 0) return;
    order.splice(drop.side === "before" ? at : at + 1, 0, rowID);
    sortByHand(store, view.id, order);
  } };
}

/** Neue Zeile anlegen; gibt die ID zurück. */
export function useAddRow(view: DatabaseView, lane?: { propertyID: string; id: string }) {
  const { store, db, scope, engine } = useDB();
  return (groupID: string | null, option?: { before: string } | { after: string } | { title: string; position?: { before: string } | { after: string } | "start" }, extra?: Record<string, PropertyValue>) => {
    if (hasAppRows(store, db)) return undefined;
    const shown = scoped(view, scope);
    // Untergruppe einer Tabelle: Ihre Kennung nennt Gruppe und Untergruppe.
    const cell = groupID === null ? undefined : cellOf(groupID), by = cell && laneProperty(db, view);
    const id = addRow(store, db.id, { values: { ...newRowValues(db, shown, groupProperty(db, view), cell?.group ?? groupID, cell && by ? { propertyID: by.id, id: cell.lane } : lane), ...extra },
      ...(option && ("title" in option ? option : { position: option })) });
    if (id) engine.keep(shown, id);
    return id;
  };
}

/**
 * Nach „New“ in Board, Galerie und Liste geht der Name der neuen Zeile auf, wie in der Tabelle. Sonst bliebe der Fokus auf
 * dem Knopf: Getipptes ginge verloren, und jedes Leerzeichen legte noch eine leere Zeile an. Liegt die Zeile nicht im
 * sichtbaren Ausschnitt, holt `reveal` sie erst herein; `false`: Die Liste enthält sie nicht. Verbirgt sie die Suche, geht die
 * Suche zu, wie in der Tabelle. Gibt den Auftrag zurück, den der Knopf mit seinem Klick erteilt.
 */
export function useNameNew(root: RefObject<HTMLElement | null>, reveal: (rowID: string) => boolean, open: (row: Block, el: HTMLElement) => void) {
  const { store } = useDB();
  const clearSearch = useContext(ClearSearch);
  const [rowID, setRowID] = useState<string>();
  useLayoutEffect(() => {
    const row = rowID === undefined ? undefined : store.blocks.get(rowID);
    if (!row) return;
    const el = root.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(row.id)}"]`);
    if (!el) { if (!reveal(row.id)) clearSearch?.(); return; }
    setRowID(undefined);
    el.scrollIntoView({ block: "nearest" });
    // Am Namen verankert: Dorthin geht der Fokus beim Schließen zurück, nicht auf den Knopf.
    open(row, el.querySelector<HTMLElement>(".dbui-card-open, .dbui-list-title") ?? el);
  });
  // Eine Zeile, die nirgends erscheint, soll nicht irgendwann später aufgehen.
  useEffect(() => {
    if (rowID === undefined) return;
    const t = setTimeout(() => setRowID(undefined), 1000);
    return () => clearTimeout(t);
  }, [rowID]);
  return (e: MouseEvent, id: string | undefined) => { ignoreSecondClick(e.nativeEvent); setRowID(id); };
}

const DOUBLE_CLICK_MS = 500, DOUBLE_CLICK_PX = 8;
/**
 * Nach „New“ rückt die Liste weiter: Der zweite Klick eines Doppelklicks träfe, was jetzt unter dem Zeiger liegt (eine andere
 * Zeile ginge auf), oder schlösse als Klick daneben den eben geöffneten Namen. An derselben Stelle zählt er deshalb nicht.
 */
function ignoreSecondClick(first: globalThis.MouseEvent) {
  if (!first.detail) return; // mit der Tastatur gedrückt
  const kinds = ["pointerdown", "mousedown", "click", "dblclick"] as const;
  const swallow = (e: globalThis.MouseEvent) => {
    if (!e.isTrusted || Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > DOUBLE_CLICK_PX) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  for (const kind of kinds) window.addEventListener(kind, swallow, true);
  setTimeout(() => { for (const kind of kinds) window.removeEventListener(kind, swallow, true); }, DOUBLE_CLICK_MS);
}

/** Unterseite „Repeat“ des Zeilenmenüs (keine Kennung eines Feldes). */
const REPEAT_SUB = "@repeat";
/** Unterseite mit allen Vorgängern, wenn sie nicht ins Menü passen. */
const WAITS_SUB = "@waits";
const WAITS_SHOWN = 4;

// Elija 15.12.2026 (Bedienung): Rechtsklick auf eine Zeile öffnet überall dieses Menü (auch in der Tabelle). Wie in
// Linear und Notion setzt man dort Status, Priorität und andere Auswahl-Felder direkt, ohne die Zelle zu treffen –
// Unterseite im selben Menü (Pfeil, „Back“), höchstens vier Felder, die Reihenfolge der Datenbank.
export function RowMenu({ row, anchor, onClose, onAddSubItem }: { row: Block; anchor: Anchor; onClose: () => void; /** Tabelle mit Unterzeilen: eine unter dieser anlegen. */ onAddSubItem?: (() => void) | undefined }) {
  const { store, db, onOpenPage, locked, rowActions } = useDB();
  const shared = rowActions?.menu?.(row.id) ?? [];
  const [sub, setSub] = useState<string | undefined>(undefined);
  // Abnahme 22.12.2026: Aufgaben wiederholen sich (Daily … Yearly), und eine Abhängigkeit ließ sich im Gantt ziehen, aber
  // dort nicht wieder lösen: Das Menü der wartenden Zeile nennt jede Aufgabe, auf die sie wartet.
  const { picks, repeat, waits } = rowCommands(store, db, row, locked);
  if (repeat && sub === REPEAT_SUB) {
    const cur = repeat.current;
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
  const release = waits?.ids.map((id) => (
    <MenuItem key={"dep-" + id} testID="row-unblock"
      onClick={() => { stopWaiting(store, row.id, waits, id); onClose(); }}>
      {`Stop waiting for “${rowTitle(store.blocks.get(id)!)}”`}
    </MenuItem>
  )) ?? [];
  if (sub === WAITS_SUB) {
    return (
      <Popover anchor={anchor} onClose={onClose} role="menu" label="Waiting for">
        <MenuItem icon={<Icon name="chevronLeft" />} label="Back from Waiting for" onClick={() => setSub(undefined)}>Waiting for</MenuItem>
        <MenuSeparator />
        {release}
      </Popover>
    );
  }
  const pick = sub ? picks.find((p) => p.prop.id === sub) : undefined;
  if (pick) {
    const open = pick.prop, cur = pick.current;
    return (
      <Popover anchor={anchor} onClose={onClose} role="menu" label={`Set ${open.name}`}>
        <MenuItem icon={<Icon name="chevronLeft" />} label={`Back from ${open.name}`} onClick={() => setSub(undefined)}>{open.name}</MenuItem>
        <MenuSeparator />
        {(open.options ?? []).map((o) => (
          <MenuItem key={o.id} selected={o.id === cur} testID={`row-set-${o.id}`}
            onClick={() => { pickOption(store, row.id, pick, o.id); onClose(); }}>
            <OptionPill name={o.name} color={o.color} of={open} />
          </MenuItem>
        ))}
      </Popover>
    );
  }
  return (
    <Popover anchor={anchor} onClose={onClose} role="menu" label="Row actions">
      {onOpenPage && <MenuItem icon={<Icon name="open" />} onClick={() => { onClose(); onOpenPage(row.id); }}>Open</MenuItem>}
      {picks.map(({ prop: p, current }) => {
        const cur = p.options?.find((o) => o.id === current);
        return <MenuItem key={p.id} more hint={cur?.name ?? "Empty"} testID={`row-prop-${p.id}`} onClick={() => setSub(p.id)}>{p.name}</MenuItem>;
      })}
      {repeat && <MenuItem more hint={repeat.current ?? "Never"} testID="row-repeat" onClick={() => setSub(REPEAT_SUB)}>Repeat</MenuItem>}
      {release.length > WAITS_SHOWN
        ? <MenuItem more hint={String(release.length)} testID="row-waits" onClick={() => setSub(WAITS_SUB)}>Waiting for</MenuItem>
        : release}
      {shared.length > 0 && <MenuSeparator />}
      {shared.map((a) => <MenuItem key={a.label} onClick={() => { onClose(); a.run(); }}>{a.label}</MenuItem>)}
      {!locked && (
        <>
          {onAddSubItem && <MenuItem icon={<Icon name="plus" />} testID="row-add-sub-item" onClick={() => { onClose(); onAddSubItem(); }}>Add sub-item</MenuItem>}
          {!hasAppRows(store, db) && <>
            <MenuItem icon={<Icon name="copy" />} onClick={() => { withRowContents(store, [row.id], () => duplicateRow(store, row.id)); onClose(); }}>Duplicate</MenuItem>
            <MenuSeparator />
          </>}
          <MenuItem icon={<Icon name="trash" />} danger onClick={() => { deleteRows(store, [row.id]); onClose(); }} testID="row-delete">Delete</MenuItem>
        </>
      )}
    </Popover>
  );
}

/** Kopf einer Gruppe (Tabelle, Liste, Galerie): Auf/Zu, Name (Status mit Kreis), Anzahl, „+“ für eine Zeile in dieser Gruppe. */
export function GroupHeader({ group, prop, within, collapsed, onToggle, onAdd, drop, level }: { group: RowGroup; prop: PropertySchema | undefined; /** Untergruppe: die Gruppe darüber. */ within?: RowGroup | undefined; collapsed: boolean; onToggle: () => void; onAdd?: (() => void) | undefined; drop?: string | undefined; /** Ebene im Baumraster (Tabelle mit Unterzeilen oder Untergruppen). */ level?: number | undefined }) {
  const { store, onOpenPage } = useDB();
  const isOption = prop && ["select", "status", "multiSelect"].includes(prop.type) && (cellOf(group.id)?.lane ?? group.id) !== "";
  const name = within ? `${group.title} in ${within.title}` : group.title;
  // Gruppe = eine verknüpfte Seite (z. B. PARA-Projekt): Icon der Seite und Name als Link, wie Notion.
  const page = group.pageID ? store.blocks.get(group.pageID) : undefined;
  const icon = page?.props?.icon;
  const emoji = typeof icon === "string" ? icon : (icon as { emoji?: string } | undefined)?.emoji;
  return (
    <div className="dbui-group-head" role="row" aria-level={level} aria-expanded={!collapsed} data-group-head={group.id} data-level={within ? 1 : undefined} data-drop={drop}>
      {/* BSD-444: Inhalt in einer Zelle (display: contents), damit role=row nur Zellen enthält */}
      <div className="dbui-contents" role="gridcell">
      <button type="button" className="dbui-icon-btn dbui-group-toggle" aria-label={`${collapsed ? "Expand" : "Collapse"} ${name}`} onClick={onToggle}>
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
      {onAdd && <span className="dbui-group-add"><BasedIconButton label={`New in ${name}`} size="sm" icon={<Icon name="plus" size={14} />} onClick={onAdd} /></span>}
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
        <div key={p.id} className="dbui-card-field" data-text={p.type === "text" ? "" : undefined} title={p.name}>
          <CellView row={row} prop={p} compact {...(p.type === "text" ? { wrap: true } : {})} onToggleCheckbox={() => {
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

/** Warum keine Zeile da ist: die Suche, ein eigener Filter oder weil es noch keine gibt (`scoped`: unter dem gewählten Eintrag). */
export const noRows = (noun: readonly [string, string] | undefined, search: string | undefined, filtered: boolean, scoped = false): string =>
  scoped && !search?.trim() && !filtered ? "Nothing here yet."
    : `No ${noun?.[1] ?? "pages"} ${search?.trim() ? `match “${search.trim()}”` : filtered ? "match the filters" : "yet"}.`;

/** Leere Liste: der Grund und, bei einer Suche ohne Treffer, der Weg zurück. */
export function NoRows({ search, filtered }: { search: string | undefined; filtered: boolean }) {
  const noun = useContext(RowNoun), clear = useContext(ClearSearch), own = useContext(OwnFilters);
  const { scope } = useDB();
  return (
    <div className="dbui-empty">
      <p role="status">{noRows(noun, search, filtered && own, !!scope || !own)}</p>
      {clear && search?.trim() ? <BasedButton label="Clear search" onClick={clear} /> : null}
    </div>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <div className="dbui-empty" role="status">{children}</div>;
}
