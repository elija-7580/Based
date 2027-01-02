// BSD-155: Liste und Galerie – virtualisiert (Zeilen bzw. Kartenreihen), mit Gruppen und „+ New“.
import { cardKeys } from "../cardKeys.js";
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { dbops, withRowContents, deleteRows, isCompleted, isTaskTracker, plainText, propertyOf, pv, RUN_ROW_PROPERTIES, setCompleted, setValue, valueCase, type Completion, type Database, type DateValue, type Block, type DatabaseView, type PropertySchema, type QueryResult, type WorkspaceStore } from "@based/core";
import { CellView, Check } from "../cells/CellView.js";
import { CellEditor } from "../cells/CellEditor.js";
import { canEdit, checkable, hasAppRows, isAppProperty } from "../logic/appRows.js";
import { ShellSlots, InlineView, PhoneRows, TypeToEdit, useDB } from "../context.js";
import { dueLabel } from "../logic/due.js";
import { scoped } from "../logic/filters.js";
import { rowTitle } from "../logic/rowTitle.js";
import { flatten, galleryColumns, limitRows, type FlatItem } from "../logic/layout.js";
import { cardCover } from "../logic/cover.js";
import { Icon, type Anchor } from "../ui.js";
import { CardBody, cardProperties, GestureNote, GroupHeader, groupProperty, hasValue, NoRows, RowMenu, sortedNote, useAddRow, useNameNew, type NoteAction } from "./shared.js";
import { useRowDrag } from "./rowDrag.js";
import { completedNote, completeRows, DeletedBar, SelectionBar, touchOnly, type RowTool } from "./Table.js";
import { useItemKeys } from "./itemKeys.js";
import { useGlide } from "./glide.js";
import { drawnSpots, useRowPick, type RowSpot } from "./rowPick.js";
import { justDeleted, undoThis, type Deleted } from "../logic/undoNote.js";
import { RowTools } from "./RowTools.js";
import { BasedRowEntry } from "@based/ui/astryx";
import { useRowGestures } from "@based/ui/native";

type DragRow = ReturnType<typeof useRowDrag>["row"];
/** Feld einer Listenzeile direkt bearbeiten (F28): derselbe Editor wie in der Tabelle, am Feld verankert. */
type EditProp = (row: Block, prop: PropertySchema, el: HTMLElement) => void;

const SIZE_KINDS: readonly FlatItem["kind"][] = ["group", "row", "cards", "new"];
const LIST_ROW = 32;
const GROUP_ROW = 44;
const PHONE_ROW = 60;

const emojiOf = (row: Block): string | undefined => {
  const icon = row.props?.icon;
  return typeof icon === "string" ? icon : (icon as { emoji?: string } | undefined)?.emoji;
};
/** Liste wie Notion: Seiten-Icon (Emoji oder Seite) vor dem Namen, keine Tabellenlinien. */
function RowIcon({ row }: { row: Block }) {
  const emoji = emojiOf(row);
  return <span className="dbui-list-icon" aria-hidden>{emoji ?? <Icon name="file" size={16} />}</span>;
}

/** Aufgabe am Telefon wie bei Things: Kästchen vorn, Fälligkeit rechts, darunter klein, was sonst noch dazugehört. */
interface TaskRow { completion: Completion; due: PropertySchema | undefined; onToggle: ((row: Block, done: boolean) => void) | undefined }

const ListRow = memo(function ListRow({ row, props, summary, agent, icons, onMenu, groupID, drag, drop, onEdit, onTool, canDuplicate, stacked, task, picked }: {
  picked: boolean;
  summary: PropertySchema | undefined;
  /** Handy: Name, darunter die ersten zwei Felder mit Wert; die ganze Zeile öffnet die Seite. */
  stacked: boolean;
  task: TaskRow | undefined;
  row: Block; props: PropertySchema[]; agent: boolean; icons: boolean; onMenu: (row: Block, el: HTMLElement) => void;
  groupID: string | null; drag: DragRow; drop: string | undefined; onEdit: EditProp | undefined;
  onTool: ((row: Block, tool: RowTool, byKey?: boolean) => void) | undefined;
  /** Zeilen der App (Runs) legt nur ein Lauf an: dort fehlt „Duplicate“. */
  canDuplicate: boolean;
}) {
  const { store, db, onOpenPage } = useDB();
  const title = propertyOf(db, "title") ?? db.properties.find((p) => p.type === "title")!;
  const done = task ? isCompleted(row, task.completion) : false;
  const status = task ? valueCase(row.values?.[task.completion.property.id])?.[1] : undefined;
  // Bei Aufgaben sagt das Kästchen, ob sie offen oder erledigt ist; der Status steht nur da, wenn er mehr sagt („In review“).
  const told = (p: PropertySchema) => task !== undefined && (p.id === task.due?.id || (p.id === task.completion.property.id && (done || status === task.completion.open)));
  const fields = stacked ? props.filter((p) => hasValue(row, p) && !told(p)).slice(0, 2) : props;
  const titleButton = (
    <button type="button" className="dbui-list-title" aria-description={picked ? "Selected" : undefined} onClick={() => onOpenPage?.(row.id)}>{icons && (!task || emojiOf(row)) && <RowIcon row={row} />}<CellView row={row} prop={title} /></button>
  );
  const dueCase = task?.due ? valueCase(row.values?.[task.due.id]) : undefined;
  const due = dueCase?.[0] === "date" ? dueLabel(dueCase[1] as DateValue, task!.due) : undefined;
  return (
    <div className="dbui-list-row" data-stacked={stacked ? "" : undefined} data-picked={picked ? "" : undefined} data-task={task ? (done ? "done" : "open") : undefined}
      onClick={(e) => {
        if (e.defaultPrevented || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
        const target = e.target as Element;
        if (target.closest("button, a, input, [role=button], [role=checkbox], .dbui-list-check, .dbui-list-tools")) return;
        onOpenPage?.(row.id);
      }} role="listitem" data-row-id={row.id} data-group-id={groupID ?? undefined} data-drop={drop} {...drag(row.id, groupID)}
      onContextMenu={(e) => { e.preventDefault(); onMenu(row, e.currentTarget); }}
      // ⌘D / ⌘⌫ wie in der Tabelle (15.12.2026), solange der Fokus auf dem Namen der Zeile steht.
      onKeyDown={(e) => {
        if (!onTool || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || !(e.target as Element).matches(".dbui-list-title")) return;
        const tool: RowTool | null = e.key.toLowerCase() === "d" ? "duplicate" : e.key === "Backspace" ? "delete" : null;
        if (!tool) return;
        e.preventDefault(); e.stopPropagation();
        // Gehalten nur einmal: Danach ist die Auswahl leer, und die Wiederholung träfe die Zeile mit dem Fokus.
        if (!e.repeat) onTool(row, tool, true);
      }}>
      {agent ? <span className="dbui-agent-bar" role="img" aria-label="Changed by Based" /> : <span className="dbui-agent-bar off" aria-hidden />}
      {task && <span className="dbui-list-check"><Check checked={done} label={`${done ? "Reopen" : "Complete"} ${rowTitle(row)}`} onToggle={task.onToggle && (() => task.onToggle!(row, !done))} /></span>}
      {summary && hasValue(row, summary) ? (
        <span className="based-row-text" style={{ paddingBlock: "var(--space-1)", cursor: "pointer" }}>
          {titleButton}
          <span className="dbui-muted" style={{ display: "flex", paddingInlineStart: icons ? "calc(var(--space-5) + var(--space-2))" : undefined, fontSize: "var(--type-description-size)" }}>
            <CellView row={row} prop={summary} compact />
          </span>
        </span>
      ) : titleButton}
      {due && <span className="dbui-list-due" data-tone={done ? undefined : due.tone} title={task!.due!.name}>{due.text}</span>}
      {fields.length > 0 && <span className="dbui-list-props">
        {fields.map((p) => onEdit && p.type !== "checkbox" && canEdit(store, db, p) ? (
          // Ein Klick oder Enter auf ein Feld öffnet dessen Editor, ohne die Seite zu öffnen.
          <span key={p.id} className="dbui-list-prop editable" data-type={p.type} title={`Edit ${p.name}`} role="button" tabIndex={0} aria-label={`Edit ${p.name}`} data-prop-id={p.id}
            onClick={(e) => { e.stopPropagation(); onEdit(row, p, e.currentTarget); }}
            onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); onEdit(row, p, e.currentTarget); } }}>
            <CellView row={row} prop={p} compact />
          </span>
        ) : <span key={p.id} className="dbui-list-prop" data-type={p.type} title={p.name}>
          {onEdit && p.type === "checkbox" && canEdit(store, db, p)
            ? <CellView row={row} prop={p} compact onToggleCheckbox={() => {
              const c = valueCase(row.values?.[p.id]);
              setValue(store, row.id, p.id, pv("checkbox", !(c?.[0] === "checkbox" && c[1] === true)));
            }} />
            : <CellView row={row} prop={p} compact />}
        </span>)}
      </span>}
      {/* Aktionen direkt an der Zeile wie in der Tabelle (15.12.2026): blenden beim Überfahren und mit Fokus ein. */}
      {onTool && (
        <span className="dbui-list-tools">
          <RowTools tools={[
            ...(canDuplicate ? [{ label: `Duplicate ${plainText(row.text) || "Untitled"}`, tooltip: "Duplicate (⌘D)", icon: "copy", run: () => onTool(row, "duplicate") }] : []),
            { label: `Delete ${plainText(row.text) || "Untitled"}`, tooltip: "Delete (⌘⌫)", icon: "trash", run: () => onTool(row, "delete") },
          ]} />
        </span>
      )}
      <button type="button" className="dbui-row-handle" aria-label="Row actions" onClick={(e) => onMenu(row, e.currentTarget)}><Icon name="more" size={14} /></button>
    </div>
  );
});

function useMenus() {
  const [menu, setMenu] = useState<{ rowID: string; anchor: Anchor } | null>(null);
  const onMenu = useMemo(() => (row: Block, el: HTMLElement) => setMenu({ rowID: row.id, anchor: el }), []);
  return { menu, setMenu, onMenu };
}

type Container = ReturnType<typeof useRowDrag>["container"];
/** `add` legt die Zeile an; ihr Name geht auf, sobald sie dasteht. */
type AddNamed = (e: MouseEvent, add: () => string | undefined) => void;
type RenderItem = (it: FlatItem, addNamed: AddNamed) => React.ReactNode;
type EditTitle = (row: Block, el: HTMLElement) => void;
const indexOfRow = (items: FlatItem[], id: string) => items.findIndex((it) => (it.kind === "row" ? it.row.id === id : it.kind === "cards" && it.rows.some((r) => r.id === id)));

function Virtual(props: {
  items: FlatItem[]; estimate: (it: FlatItem) => number; render: RenderItem; label: string; testID: string; container: Container; onEditTitle: EditTitle;
  /** Letztes Element nie aus dem DOM nehmen (offener Entwurf). */
  keepLast?: boolean;
}) {
  // BSD-255 Teil 2: inline in einer Seite ohne eigenen Scroller – alles im Fluss der Seite, begrenzt mit „Load more“.
  const inline = useContext(InlineView);
  return inline ? <Flow {...props} pageSize={inline.pageSize} /> : <Scrolled {...props} />;
}

function Flow({ items: all, render, label, testID, pageSize, container, onEditTitle }: { items: FlatItem[]; render: RenderItem; label: string; testID: string; pageSize: number; container: Container; onEditTitle: EditTitle }) {
  const [limit, setLimit] = useState(pageSize);
  const { items, hidden } = useMemo(() => limitRows(all, limit), [all, limit]);
  const flow = useRef<HTMLDivElement>(null);
  const name = useNameNew(flow, (id) => {
    const there = indexOfRow(all, id) >= 0;
    if (hidden > 0 && there) setLimit((l) => l + pageSize);
    return there;
  }, onEditTitle);
  return (
    <div className="dbui-flow" data-testid={testID} ref={flow}>
      <div className="dbui-vlist static" role="list" aria-label={label} onKeyDown={cardKeys} {...container}>
        {items.map((it) => <div key={it.key} className="dbui-vitem static">{render(it, (e, add) => name(e, add()))}</div>)}
      </div>
      {hidden > 0 ? (
        <button type="button" className="dbui-load-more" onClick={() => setLimit((l) => l + pageSize)}>
          Load more <span className="dbui-count">{Math.min(hidden, pageSize)} of {hidden}</span>
        </button>
      ) : null}
    </div>
  );
}

function Scrolled({ items, estimate, render, label, testID, container, keepLast, onEditTitle }: {
  keepLast?: boolean; onEditTitle: EditTitle;
  items: FlatItem[]; estimate: (it: FlatItem) => number; render: RenderItem; label: string; testID: string; container: Container;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const getItemKey = useItemKeys(items, SIZE_KINDS.map((kind) => estimate({ kind } as FlatItem)).join());
  const listRef = useRef<HTMLDivElement>(null);
  useGlide(listRef, getItemKey);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => estimate(items[i]!),
    getItemKey,
    overscan: 6,
    rangeExtractor: (range) => {
      const shown = defaultRangeExtractor(range);
      if (keepLast && shown.at(-1) !== range.count - 1) shown.push(range.count - 1);
      return shown;
    },
  });
  const name = useNameNew(scrollRef, (id) => { const i = indexOfRow(items, id); if (i >= 0) virtualizer.scrollToIndex(i); return i >= 0; }, onEditTitle);
  return (
    <div className="dbui-scroll" ref={scrollRef} data-testid={testID}>
      <div className="dbui-vlist" ref={listRef} role="list" aria-label={label} style={{ height: virtualizer.getTotalSize() }} onKeyDown={cardKeys} {...container}>
        {virtualizer.getVirtualItems().map((vi) => (
          <div key={vi.key} className="dbui-vitem" data-index={vi.index} ref={virtualizer.measureElement} style={{ transform: `translateY(${vi.start}px)` }}>
            {render(items[vi.index]!, (e, add) => name(e, add()))}
          </div>
        ))}
      </div>
    </div>
  );
}

function useGroups(result: QueryResult, locked: boolean, columns?: number) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const flat = useRef<FlatItem[]>([]);
  const items = useMemo(() => (flat.current = flatten(result, { collapsed, newRow: !locked, ...(columns ? { columns } : {}) }, flat.current)), [result, collapsed, locked, columns]);
  const toggle = (id: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return { items, toggle };
}

export function ListLayout({ view, result, search }: { view: DatabaseView; result: QueryResult; search?: string }) {
  const stacked = useContext(PhoneRows);
  const { store, db, engine, locked, scope, isAgentEdit, onOpenPage } = useDB();
  // Zeigt ein schmales Board die Läufe als Liste, gehört die Zusammenfassung zur
  // Entscheidung unter dem Titel. Agent und übrige Felder bleiben in ihren Spalten.
  const compactBoard = !stacked && store.views.get(view.id)?.type === "board" && hasAppRows(store, db);
  const { props, summary } = useMemo(() => {
    const fields = cardProperties(view, db);
    const summary = compactBoard ? fields.find(p => p.id === RUN_ROW_PROPERTIES.summary) : undefined;
    return { props: summary ? fields.filter(p => p !== summary) : fields, summary };
  }, [view, db, compactBoard]);
  const { items, toggle } = useGroups(result, locked || hasAppRows(store, db));
  const { menu, setMenu, onMenu } = useMenus();
  const addRow = useAddRow(view);
  const gp = groupProperty(db, view);
  const menuRow = menu ? store.blocks.get(menu.rowID) : undefined;
  const wrap = useRef<HTMLDivElement>(null);
  const [note, setNoteState] = useState<NoteAction | null>(null);
  const [deleted, setDeletedState] = useState<Deleted | null>(null);
  // Ein Hinweis zur Zeit: Zwei „Undo“ nebeneinander meinten verschiedene Schritte.
  const setNote = (n: NoteAction | null) => { setDeletedState(null); setNoteState(n); };
  const setDeleted = (d: Deleted | null) => { setNoteState(null); setDeletedState(d); };
  const undo = (text: string): NoteAction => ({ text, label: "Undo", run: undoThis(store) });
  const drag = useRowDrag({ store, view, group: gp, locked: locked || !!gp && isAppProperty(store, db, gp.id), axis: "y", touch: stacked, onSorted: (rowID, drop) => setNote(sortedNote(store, db, view, result, rowID, drop)) });
  const completion = useMemo(() => (stacked ? checkable(store, db) : undefined), [stacked, store, db]);
  const [editing, setEditing] = useState<{ rowID: string; propID: string; anchor: Anchor } | null>(null);
  const onEdit = useMemo<EditProp | undefined>(() => (locked ? undefined : (row, prop, el) => setEditing({ rowID: row.id, propID: prop.id, anchor: el })), [locked]);
  const onEditTitle = useCallback((row: Block, el: HTMLElement) => {
    setEditing({ rowID: row.id, propID: db.properties.find((p) => p.type === "title")?.id ?? "title", anchor: el });
  }, [db]);
  const editRow = editing ? store.blocks.get(editing.rowID) : undefined;
  const editProp = editing ? propertyOf(db, editing.propID) : undefined;
  const due = completion ? props.find((p) => p.type === "date") : undefined;
  /** Erledigt per Kästchen: die Zeile bleibt durchgestrichen stehen, auch wenn der Filter der Ansicht Erledigtes ausblendet. */
  const complete = useRef<(row: Block, done: boolean, stay: boolean) => void>(() => undefined);
  complete.current = (row, done, stay) => {
    if (stay) engine.keep(scoped(view, scope), row.id);
    setCompleted(store, row.id, completion!, done);
    setNote(done ? undo("Completed") : null);
  };
  const task = useMemo<TaskRow | undefined>(() => (completion
    ? { completion, due, onToggle: locked ? undefined : (row, done) => complete.current(row, done, true) } : undefined), [completion, due, locked]);
  // Telefon: Wischen, langes Drücken und Sortieren mit dem Finger (packages/ui native/rowGestures.ts).
  useRowGestures(wrap, stacked ? { row: ".dbui-list-row[data-row-id]", ghost: "dbui-root row-ghost-list", at: (el) => {
    const row = store.blocks.get(el.dataset.rowId!);
    if (!row) return undefined;
    if (locked) return {};
    const done = completion ? isCompleted(row, completion) : false;
    const day = props.find((p) => p.type === "date" && canEdit(store, db, p));
    return {
      left: completion
        ? { label: done ? "Reopen" : "Complete", tone: done ? "plain" : "done", leaves: !!view.filter?.items.length || !!view.groupBy, run: () => complete.current(row, !done, false) }
        : { label: "Delete", tone: "danger", leaves: true, run: () => { deleteRows(store, [row.id]); setNote(undo("Deleted")); } },
      right: day ? { label: day.name, run: () => setEditing({ rowID: row.id, propID: day.id, anchor: el.parentElement ?? el }) } : undefined,
      lift: () => drag.lift(row.id, el.dataset.groupId ?? null, wrap.current),
    };
  } } : undefined);
  /** Duplizieren oder Löschen aus den Werkzeugen der Zeile und per ⌘D / ⌘⌫; nach dem Löschen steht der Fokus auf der Nachbarzeile. */
  const tool = useRef<(row: Block, t: RowTool, byKey?: boolean) => void>(() => undefined);
  // Handy: Serieneingabe wie in der Tabelle, und nur dort, wo die neue Zeile auch am sichtbaren Ende landet.
  const typeToEdit = useContext(TypeToEdit);
  const canAppend = stacked && !locked && typeToEdit && !scope && !search && !view.sorts?.length && !view.filter?.items.length
    && !view.groupBy && !result.groups && !isTaskTracker(store.blocks.get(db.blockID));
  const [entering, setEntering] = useState(false);
  const appending = entering && canAppend;
  const startEntry = canAppend && !result.rows.length;
  const entry = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el || !startEntry) return;
    const start = (e: Event) => { e.preventDefault(); setEntering(true); };
    el.addEventListener("dbui:enter", start);
    return () => el.removeEventListener("dbui:enter", start);
  }, [startEntry]);
  useLayoutEffect(() => {
    if (!appending) return;
    entry.current?.focus({ preventScroll: true });
    entry.current?.scrollIntoView({ block: "nearest" });
  }, [appending, result.rows.length]);
  const finishEntry = (returnFocus: boolean) => {
    setEntering(false);
    if (returnFocus) requestAnimationFrame(() => [...(wrap.current?.querySelectorAll<HTMLElement>(".dbui-list-title") ?? [])].at(-1)?.focus());
  };
  tool.current = (row, t, byKey) => {
    // Tasten gelten der Auswahl, das Werkzeug einer Zeile dieser Zeile (und der Auswahl, wenn sie dazugehört).
    const ids = pick.has(row.id) || (byKey && pick.ids.length) ? [...pick.ids] : [row.id];
    if (t === "duplicate") { if (hasAppRows(store, db)) return; withRowContents(store, ids, () => dbops.duplicateRows(store, ids)); return; }
    const deleting = new Set(ids), rest = order().filter((id) => !deleting.has(id) || id === row.id);
    const k = rest.indexOf(row.id);
    const next = deleting.has(row.id) ? rest[k + 1] ?? rest[k - 1] : row.id;
    deleteRows(store, ids);
    pick.clear();
    setDeleted(justDeleted(store, ids.length));
    if (next) requestAnimationFrame(() => wrap.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(next)}"] .dbui-list-title`)?.focus());
  };
  const onTool = useMemo(() => (locked || touchOnly() ? undefined : (row: Block, t: RowTool, byKey?: boolean) => tool.current(row, t, byKey)), [locked]);
  // Mehrere auf einmal, in der Reihenfolge der Gruppen; am Telefon wischt man stattdessen.
  const order = useCallback(() => (result.groups ? [...new Set(result.groups.flatMap((g) => g.rows.map((r) => r.id)))] : result.rows.map((r) => r.id)), [result]);
  const markDone = (ids: string[]) => {
    const n = completeRows(store, db, ids);
    pick.clear();
    if (n) setNote(undo(completedNote(n)));
  };
  const inline = useContext(InlineView);
  const shown = (root: HTMLElement): RowSpot[] => (inline ? drawnSpots(root) : items.flatMap((it) => (it.kind === "row" ? { id: it.row.id, group: it.groupID } : [])));
  const pick = useRowPick(order, shown, !locked && !stacked, checkable(store, db) ? markDone : undefined);
  return (
    <div className="dbui-list-wrap" ref={wrap} {...pick.props} data-row-entry-start={startEntry ? "" : undefined}>
      {pick.ids.length ? <SelectionBar ids={pick.ids} onClear={pick.clear} onDeleted={setDeleted} onDone={markDone} /> : null}
      {deleted && !pick.ids.length ? <DeletedBar deleted={deleted} onDone={() => setDeleted(null)} /> : null}
      {note && !pick.ids.length ? <GestureNote note={note} onDone={() => setNote(null)} /> : null}
      <Virtual items={items} label={view.name} testID="list-scroll" keepLast={appending} container={drag.container} estimate={(it) => (it.kind === "group" ? GROUP_ROW : stacked ? PHONE_ROW : LIST_ROW)} onEditTitle={onEditTitle} render={(it, addNamed) => {
        if (it.kind === "group") return <GroupHeader group={it.group} prop={gp} collapsed={it.collapsed} onToggle={() => toggle(it.group.id)} drop={drag.marker(undefined, it.group.id)} />;
        if (it.kind === "new" && appending) return <div className="dbui-list-entry"><BasedRowEntry inputRef={entry} onAdd={(title) => { addRow(null, { title }); }} onFinish={finishEntry} /></div>;
        if (it.kind === "new") return <button type="button" className="dbui-new-row" onClick={(e) => {
          if (canAppend) { setEntering(true); return; }
          if (!stacked || !onOpenPage) { addNamed(e, () => addRow(it.groupID)); return; }
          const id = addRow(it.groupID);
          if (id) onOpenPage(id);
        }}><Icon name="plus" size={14} />New</button>;
        if (it.kind === "row") return <ListRow row={it.row} props={props} summary={summary} agent={isAgentEdit(it.row)} icons={view.showIcons !== false} onMenu={onMenu} groupID={it.groupID} drag={drag.row} drop={drag.marker(it.row.id)} onEdit={stacked ? undefined : onEdit} onTool={onTool} canDuplicate={!hasAppRows(store, db)} stacked={stacked} task={task} picked={pick.has(it.row.id)} />;
        return null;
      }} />
      {result.rows.length === 0 && <NoRows search={search} filtered={!!view.filter?.items.length} />}
      {menu && menuRow && <RowMenu row={menuRow} anchor={menu.anchor} onClose={() => setMenu(null)} />}
      {editing && editRow && editProp && <CellEditor row={editRow} prop={editProp} anchor={editing.anchor} onClose={() => { const el = editing.anchor; setEditing(null); if (el instanceof HTMLElement) el.focus(); }} />}
    </div>
  );
}

/** Anfang des Seiteninhalts auf der Karte. Er ändert sich, ohne dass sich die Zeile ändert, und kommt deshalb als Text in die Karte. */
const previewOf = (store: WorkspaceStore, db: Database, row: Block, view: DatabaseView): string => {
  const cover = cardCover(store, db, view, row);
  return cover && "text" in cover ? cover.text : "";
};

/** Hochgeladenes Bild: Die Adresse kommt aus dem Speicher der App. Bis dahin, oder wenn es nicht geht, bleibt die Fläche leer. */
function AssetImage({ id }: { id: string }) {
  const { files } = useContext(ShellSlots);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    files?.open(id, () => live).then((u) => { if (live) setSrc(u); }, () => undefined);
    return () => { live = false; };
  }, [files, id]);
  return src ? <img src={src} alt="" loading="lazy" /> : null;
}

/** Vorschau oben auf der Karte (logic/cover.ts). */
function Cover({ row, view }: { row: Block; view: DatabaseView }) {
  const { store, db } = useDB();
  const cover = cardCover(store, db, view, row);
  if (!cover) return null;
  if ("text" in cover) return <div className="dbui-cover content">{cover.text}</div>;
  if ("emoji" in cover) return <div className="dbui-cover icon">{cover.emoji ?? <Icon name="file" size={28} />}</div>;
  if ("color" in cover) return <div className={`dbui-cover tone-${cover.color}`} />;
  if ("asset" in cover) return <div className="dbui-cover"><AssetImage key={cover.asset} id={cover.asset} /></div>;
  return <div className="dbui-cover">{cover.image ? <img src={cover.image} alt="" loading="lazy" /> : null}</div>;
}

/** Karte der Galerie: beim Rollen zeichnen sich nur neu hereingerollte Karten, nicht alle sichtbaren. */
const GalleryCard = memo(function GalleryCard({ row, view, props, agent, groupID, drop, drag, onMenu, onEditTitle }: {
  row: Block; view: DatabaseView; /** Nur damit die Karte neu zeichnet, wenn sich der Seiteninhalt ändert. */ preview: string; props: PropertySchema[]; agent: boolean; groupID: string | null; drop: string | undefined; drag: DragRow;
  onMenu: (row: Block, el: HTMLElement) => void; onEditTitle: (row: Block, el: HTMLElement) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className={"dbui-card gallery size-" + (view.cardSize ?? "medium")} data-row-id={row.id} data-group-id={groupID ?? undefined} data-drop={drop} role="listitem" {...drag(row.id, groupID)}
      onContextMenu={(e) => { e.preventDefault(); onMenu(row, e.currentTarget); }}>
      {agent ? <span className="dbui-card-bar changed" role="img" aria-label="Changed by Based" /> : <span className="dbui-card-bar" aria-hidden />}
      <Cover row={row} view={view} />
      <div className="dbui-card-text">
        <CardBody row={row} props={props} onEditTitle={() => ref.current && onEditTitle(row, ref.current)} />
      </div>
      <button type="button" className="dbui-card-menu" aria-label="Card actions" onClick={(e) => onMenu(row, e.currentTarget)}><Icon name="more" size={14} /></button>
    </div>
  );
});

const CARD_HEIGHT: Record<string, number> = { small: 180, medium: 220, large: 280 };

export function GalleryLayout({ view, result, search }: { view: DatabaseView; result: QueryResult; search?: string }) {
  const { store, db, locked, isAgentEdit } = useDB();
  const props = useMemo(() => cardProperties(view, db), [view, db]);
  const phone = useContext(PhoneRows);
  const outer = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth - 48));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const columns = galleryColumns(width, view.cardSize);
  const { items, toggle } = useGroups(result, locked || hasAppRows(store, db), columns);
  const { menu, setMenu, onMenu } = useMenus();
  const [editing, setEditing] = useState<{ rowID: string; anchor: Anchor } | null>(null);
  const addRow = useAddRow(view);
  // „New“ bleibt neben der neuen Karte oft stehen: Der zweite Klick eines Doppelklicks legt keine zweite an, er öffnet ihren
  // Namen wieder (als Klick neben das Feld hatte er ihn eben geschlossen).
  const added = useRef<string>(undefined);
  const gp = groupProperty(db, view);
  const menuRow = menu ? store.blocks.get(menu.rowID) : undefined;
  const editRow = editing ? store.blocks.get(editing.rowID) : undefined;
  const title = db.properties.find((p) => p.type === "title") ?? { id: "title", name: "Name", type: "title" };
  // An der Karte, auf die geklickt wurde: Nach Tags gruppiert steht dieselbe Seite mehrmals da.
  const onEditTitle = useCallback((row: Block, el: HTMLElement) => setEditing({ rowID: row.id, anchor: el }), []);
  const [note, setNote] = useState<NoteAction | null>(null);
  const drag = useRowDrag({ store, view, group: gp, locked: locked || !!gp && isAppProperty(store, db, gp.id), axis: "x", touch: phone, onSorted: (rowID, drop) => setNote(sortedNote(store, db, view, result, rowID, drop)) });
  useRowGestures(outer, phone ? { row: ".dbui-card[data-row-id]", ghost: "dbui-root", free: true, at: (el) => (locked || gp && isAppProperty(store, db, gp.id) ? {}
    : { lift: () => drag.lift(el.dataset.rowId!, el.dataset.groupId ?? null, outer.current) }) } : undefined);
  return (
    <div className="dbui-gallery-wrap" ref={outer} onKeyDown={cardKeys}>
      {note ? <GestureNote note={note} onDone={() => setNote(null)} /> : null}
      <Virtual items={items} label={view.name} testID="gallery-scroll" container={drag.container} estimate={(it) => (it.kind === "cards" ? (CARD_HEIGHT[view.cardSize ?? "medium"] ?? 220) + 16 : GROUP_ROW)} onEditTitle={(row, el) => setEditing({ rowID: row.id, anchor: el })} render={(it, addNamed) => {
        if (it.kind === "group") return <GroupHeader group={it.group} prop={gp} collapsed={it.collapsed} onToggle={() => toggle(it.group.id)} drop={drag.marker(undefined, it.group.id)} />;
        if (it.kind === "new") return <button type="button" className="dbui-new-row" onClick={(e) => addNamed(e, () => (e.detail < 2 ? added.current = addRow(it.groupID) : added.current))}><Icon name="plus" size={14} />New</button>;
        if (it.kind !== "cards") return null;
        return (
          <div className="dbui-gallery-row" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {it.rows.map((row) => <GalleryCard key={row.id} row={row} view={view} preview={previewOf(store, db, row, view)} props={props} agent={isAgentEdit(row)} groupID={it.groupID} drop={drag.marker(row.id)} drag={drag.row} onMenu={onMenu} onEditTitle={onEditTitle} />)}
          </div>
        );
      }} />
      {result.rows.length === 0 && <NoRows search={search} filtered={!!view.filter?.items.length} />}
      {menu && menuRow && <RowMenu row={menuRow} anchor={menu.anchor} onClose={() => setMenu(null)} />}
      {editing && editRow && <CellEditor row={editRow} prop={title} anchor={editing.anchor} onClose={() => setEditing(null)} />}
    </div>
  );
}
