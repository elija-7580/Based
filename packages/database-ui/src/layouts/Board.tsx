// BSD-155: Board – Spalten als Flächen (surface-raised, Radius 18), jede Spalte virtualisiert und für sich
// scrollbar; Karten per Drag & Drop in andere Spalten bzw. an andere Stellen (moveRowToGroup, ein Undo-Schritt).
// Swimlanes (11.12.2026, Tasks wie Macro): mit `swimlanePropertyID` steht das Board in Bahnen übereinander, je
// Wert dieser Property eine; eine Karte in eine andere Zelle ziehen setzt Spalte und Bahn zugleich (moveRowToCell).
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { groupSettable, moveRowToCell, moveRowToGroup, rowsOf, setGroupHidden, type Block, type DatabaseView, type PropertySchema, type QueryResult, type RowGroup } from "@based/core";
import { CellEditor } from "../cells/CellEditor.js";
import { InlineView, PhoneRows, useDB } from "../context.js";
import { Icon, OptionPill, type Anchor } from "../ui.js";
import { cardKeys } from "../cardKeys.js";
import { CardBody, cardProperties, EmptyState, GestureNote, type NoteAction, groupProperty, RowMenu, sortedNote, useAddRow, useNameNew } from "./shared.js";
import { checkable, hasAppRows, isAppProperty } from "../logic/appRows.js";
import { completedNote, completeRows, DeletedBar, SelectionBar } from "./Table.js";
import { drawnSpots, useRowPick, type RowSpot } from "./rowPick.js";
import { sameOrder, useGlide } from "./glide.js";
import { undoThis, type Deleted } from "../logic/undoNote.js";
import { boardLanes, laneProperty, type BoardLane } from "../logic/lanes.js";
import { useScrollEdges } from "../scrollEdges.js";
import { BasedEmpty, BasedIconButton } from "@based/ui/astryx";
import { useRowGestures, type RowSort } from "@based/ui/native";

const CARD_ESTIMATE = 72;
const CARD_GAP = 8;
const DRAG_TYPE = "application/x-based-row";

/** `board`: das Board, aus dem gezogen wird. In einem anderen meinen Spalte und Bahn eine andere Property. */
let dragging: { rowID: string; from: string; lane?: string | undefined; board: Element | null } | null = null;
const boardOf = (el: Element) => el.closest(".dbui-board");

/** Ziel beim Ziehen mit dem Finger: Spalte, Bahn und die Karte, vor der abgelegt wird (`null` = am Ende). */
interface TouchDrop { groupID: string; laneID: string | undefined; before: string | null }

/** Ist die Karte gewählt (layouts/rowPick.tsx)? Als Kontext, damit Bahnen und Spalten es nicht durchreichen. */
const Picked = createContext<(id: string) => boolean>(() => false);

/** Bahn einer Zelle: Property und Gruppe (wie im Abfrageergebnis). */
interface Lane { propertyID: string; id: string }

const Card = memo(function Card({ row, props, agent, draggable, groupID, laneID, onMenu, onEditTitle, picked }: {
  picked: boolean;
  row: Block; props: PropertySchema[]; agent: boolean; draggable: boolean; groupID: string; laneID?: string | undefined;
  onMenu: (row: Block, el: HTMLElement) => void; onEditTitle: (row: Block, el: HTMLElement) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className="dbui-card" data-row-id={row.id} data-picked={picked ? "" : undefined} aria-description={picked ? "Selected" : undefined} draggable={draggable} role="listitem"
      onDragStart={(e) => { dragging = { rowID: row.id, from: groupID, lane: laneID, board: boardOf(e.currentTarget) }; e.dataTransfer.setData(DRAG_TYPE, row.id); e.dataTransfer.effectAllowed = "move"; }}
      onDragEnd={() => { dragging = null; }}
      onContextMenu={(e) => { e.preventDefault(); onMenu(row, e.currentTarget); }}>
      {agent ? <span className="dbui-card-bar changed" role="img" aria-label="Changed by Based" /> : <span className="dbui-card-bar" aria-hidden />}
      <CardBody row={row} props={props} onEditTitle={() => ref.current && onEditTitle(row, ref.current)} />
      <button type="button" className="dbui-card-menu" aria-label="Card actions" onClick={(e) => onMenu(row, e.currentTarget)}><Icon name="more" size={14} /></button>
    </div>
  );
});

/** In einer sortierten Ansicht in derselben Spalte abgelegt: den Platz bestimmt die Sortierung. */
type OnSorted = (rowID: string, drop: { rowID: string; side: "before" | "after" }) => void;

function Column({ group, gp, view, props, onMenu, onEditTitle, onSorted, lane, touch }: {
  onSorted: OnSorted;
  touch: TouchDrop | null;
  group: RowGroup; gp: PropertySchema; view: DatabaseView; props: PropertySchema[];
  onMenu: (row: Block, el: HTMLElement) => void; onEditTitle: (row: Block, el: HTMLElement) => void;
  /** In einer Bahn: deren Property und Gruppe; die Spalte wächst dann mit ihren Karten (kein eigener Scroller). */
  lane?: Lane | undefined;
}) {
  const { store, db, locked, isAgentEdit } = useDB();
  const picked = useContext(Picked);
  const scrollRef = useRef<HTMLDivElement>(null);
  const phone = useContext(PhoneRows);
  const [over, setDrop] = useState<{ before: string | null } | null>(null);
  const drop = over ?? (touch && touch.groupID === group.id && touch.laneID === lane?.id ? touch : null);
  // Sortiert bestimmt die Sortierung den Platz: Dann leuchtet nur die Spalte, kein Strich verspricht eine Stelle.
  const mark = (view.sorts?.length ?? 0) > 0 ? null : drop;
  const addRow = useAddRow(view, lane);
  const appRows = hasAppRows(store, db);
  // Spalte oder Bahn, die die App schreibt: Ziehen setzte dort einen Stand, den der Lauf nicht hat.
  const fixed = locked || isAppProperty(store, db, gp.id) || !!lane && isAppProperty(store, db, lane.propertyID);
  // Nach Datum oder „Created time“ gruppiert setzt Ziehen keinen Wert: dort nur umsortieren, und kein „New in …“.
  const settable = groupSettable(gp);
  const fits = (from: string) => settable || from === group.id;
  // BSD-255 Teil 2: inline wächst die Spalte mit der Seite (kein eigener Scroller), „Load more“ je Spalte.
  // In einer Bahn genauso: die Bahnen stehen übereinander, das Board rollt als Ganzes.
  const inlineCtx = useContext(InlineView);
  const inline = inlineCtx ?? (lane ? { pageSize: Infinity } : null);
  const [limit, setLimit] = useState(inline?.pageSize ?? Infinity);
  const rows = inline && limit < group.rows.length ? group.rows.slice(0, limit) : group.rows;
  const hiddenCards = group.rows.length - rows.length;
  // Feste Funktion je Kartenliste: mit einer neuen je Rendern legt der Virtualisierer die Maße aller Karten neu an.
  const getItemKey = useCallback((i: number) => rows[i]?.id ?? i, [rows]);
  const cardsRef = useRef<HTMLDivElement>(null);
  useGlide(cardsRef, rows, sameOrder);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => CARD_ESTIMATE,
    getItemKey,
    gap: CARD_GAP,
    overscan: 6,
  });
  const name = useNameNew(scrollRef, (id) => {
    const i = group.rows.findIndex((r) => r.id === id);
    if (i >= limit) setLimit(i + 1); else if (i >= 0) virtualizer.scrollToIndex(i);
    return i >= 0;
  }, onEditTitle);
  const addNamed = (e: MouseEvent) => name(e, addRow(group.id));
  const sorted = (view.sorts?.length ?? 0) > 0;
  // Abgebrochen (Esc, außerhalb losgelassen) endet das Ziehen an der Karte, oft in einer anderen Spalte als der markierten.
  const marked = over !== null;
  useEffect(() => {
    if (!marked) return;
    const clear = () => setDrop(null);
    document.addEventListener("dragend", clear);
    return () => document.removeEventListener("dragend", clear);
  }, [marked]);
  const isOption = ["select", "status", "multiSelect"].includes(gp.type) && group.id !== "";

  const target = (e: DragEvent<HTMLElement>): { before: string | null } => {
    const card = (e.target as HTMLElement).closest<HTMLElement>("[data-row-id]");
    if (!card || !scrollRef.current?.contains(card)) return { before: null };
    const r = card.getBoundingClientRect();
    const id = card.dataset.rowId!;
    if (e.clientY < r.top + r.height / 2) return { before: id };
    const i = rows.findIndex((x) => x.id === id);
    return { before: rows[i + 1]?.id ?? null };
  };
  const onDragOver = (e: DragEvent<HTMLElement>) => {
    if (fixed || !dragging || dragging.board !== boardOf(e.currentTarget) || !fits(dragging.from)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const t = target(e);
    if (t.before !== over?.before || !over) setDrop(t);
  };
  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const d = dragging;
    const t = target(e);
    setDrop(null);
    if (!d || d.board !== boardOf(e.currentTarget)) return;
    dragging = null;
    if (fixed || !fits(d.from)) return;
    const last = rows[rows.length - 1];
    if (sorted && d.from === group.id && d.lane === lane?.id) {
      const by = t.before ?? last?.id;
      if (by && by !== d.rowID) onSorted(d.rowID, { rowID: by, side: t.before ? "before" : "after" });
      return;
    }
    const position = sorted ? undefined : t.before ? { before: t.before } : last && last.id !== d.rowID ? { after: last.id } : undefined;
    if (lane) moveRowToCell(store, d.rowID, { propertyID: gp.id, from: d.from, to: group.id }, { propertyID: lane.propertyID, from: d.lane, to: lane.id }, position);
    else moveRowToGroup(store, d.rowID, gp.id, d.from, group.id, position);
  };

  return (
    <section className={"dbui-board-col" + (drop ? " drop" : "")} aria-label={group.title} data-group-id={group.id} data-lane-id={lane?.id}
      style={appRows && !phone && !lane ? { minWidth: "calc(var(--space-8) * 2 + var(--space-5))" } : undefined}
      onDragOver={onDragOver} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }} onDrop={onDrop}>
      <header className="dbui-board-head">
        {isOption ? <OptionPill name={group.title} color={group.color} of={gp} /> : <span className="dbui-group-title" title={group.title}>{group.title}</span>}
        <span className="dbui-count">{group.rows.length}</span>
        {!locked && <button type="button" className="dbui-icon-btn" aria-label={`Hide ${group.title}`} onClick={() => setGroupHidden(store, view.id, group.id, true)}><Icon name="eyeOff" size={14} /></button>}
        {!locked && !appRows && settable && <button type="button" className="dbui-icon-btn" aria-label={`New in ${group.title}`} onClick={addNamed}><Icon name="plus" size={14} /></button>}
      </header>
      <div className="dbui-board-scroll" ref={scrollRef} role="list" aria-label={`${group.title} cards`}>
        {inline ? (
          <div className="dbui-board-inner static">
            {rows.map((row) => (
              <div key={row.id} className={"dbui-card-slot static" + (mark?.before === row.id ? " drop-before" : "")}>
                <Card row={row} props={props} picked={picked(row.id)} agent={isAgentEdit(row)} draggable={!fixed && !phone} groupID={group.id} laneID={lane?.id} onMenu={onMenu} onEditTitle={onEditTitle} />
              </div>
            ))}
          </div>
        ) : (
        <div className="dbui-board-inner" ref={cardsRef} style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((vi) => {
            const row = rows[vi.index]!;
            return (
              <div key={vi.key} className={"dbui-card-slot" + (mark?.before === row.id ? " drop-before" : "")} data-index={vi.index} ref={virtualizer.measureElement}
                style={{ transform: `translateY(${vi.start}px)` }}>
                <Card row={row} props={props} picked={picked(row.id)} agent={isAgentEdit(row)} draggable={!fixed && !phone} groupID={group.id} laneID={lane?.id} onMenu={onMenu} onEditTitle={onEditTitle} />
              </div>
            );
          })}
        </div>
        )}
        {mark && mark.before === null && <div className="dbui-drop-end" aria-hidden />}
      </div>
      {hiddenCards > 0 ? (
        <button type="button" className="dbui-load-more" onClick={() => setLimit((l) => l + (inline?.pageSize ?? 25))}>
          Load more <span className="dbui-count">{Math.min(hiddenCards, inline?.pageSize ?? 25)} of {hiddenCards}</span>
        </button>
      ) : null}
      {!locked && !appRows && settable && <button type="button" className="dbui-new-row" onClick={addNamed}><Icon name="plus" size={14} />New</button>}
    </section>
  );
}

/** Bahnen des Boards (logic/lanes.ts). */
function useLanes(view: DatabaseView, result: QueryResult): { prop: PropertySchema; lanes: BoardLane[] } | undefined {
  const { db, engine, version, scope } = useDB();
  const prop = laneProperty(db, view);
  return useMemo(() => (prop && result.groups ? { prop, lanes: boardLanes(engine, view, scope, prop, result.groups) } : undefined), [prop, result, view, scope, engine, version]);
}

function Lanes({ view, gp, props, prop, lanes, onMenu, onEditTitle, onSorted, touch }: {
  onSorted: OnSorted;
  touch: TouchDrop | null;
  view: DatabaseView; gp: PropertySchema; props: PropertySchema[]; prop: PropertySchema; lanes: BoardLane[];
  onMenu: (row: Block, el: HTMLElement) => void; onEditTitle: (row: Block, el: HTMLElement) => void;
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const isOption = ["select", "status", "multiSelect"].includes(prop.type);
  return (
    <>
      {lanes.map(({ group, columns }) => {
        const shut = closed.has(group.id);
        const count = columns.reduce((n, c) => n + c.rows.length, 0);
        return (
          <section key={group.id} className="dbui-lane" aria-label={`${prop.name}: ${group.title}`} data-lane={group.id}>
            <header className="dbui-lane-head">
              <BasedIconButton size="sm" label={`${shut ? "Expand" : "Collapse"} ${group.title}`} icon={<Icon name={shut ? "chevronRight" : "chevronDown"} size={14} />}
                onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(group.id)) n.delete(group.id); else n.add(group.id); return n; })} />
              {isOption && group.id !== "" ? <OptionPill name={group.title} color={group.color} of={prop} /> : <span className="dbui-group-title">{group.title}</span>}
              <span className="dbui-count">{count}</span>
            </header>
            {!shut && (
              <div className="dbui-lane-cols">
                {columns.map((g) => <Column key={g.id} group={g} gp={gp} view={view} props={props} onMenu={onMenu} onEditTitle={onEditTitle} onSorted={onSorted} lane={{ propertyID: prop.id, id: group.id }} touch={touch} />)}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

export function BoardLayout({ view, result }: { view: DatabaseView; result: QueryResult }) {
  const { store, db } = useDB();
  const gp = groupProperty(db, view);
  // Läufe legt nur die App an: Ohne einen stünde hier nur die ausgeblendete Gruppe, ohne ein Wort dazu.
  if (hasAppRows(store, db) && !rowsOf(store, db.id).length) return <BasedEmpty title="No runs yet" description="When an agent works on a task, its run shows up here." testID="runs-empty" />;
  if (!gp || !result.groups) return <EmptyState>Group this board by a Status or Select property (View settings → Group by).</EmptyState>;
  return <GroupedBoard view={view} result={result} gp={gp} groups={result.groups} />;
}

/** Eigene Komponente: verliert das Board im laufenden Betrieb seine Gruppe, bleibt die Reihenfolge der Hooks gleich. */
function GroupedBoard({ view, result, gp, groups }: { view: DatabaseView; result: QueryResult; gp: PropertySchema; groups: RowGroup[] }) {
  const { store, db, locked } = useDB();
  const lanes = useLanes(view, result);
  const props = useMemo(() => cardProperties(view, db), [view, db]);
  const [menu, setMenu] = useState<{ rowID: string; anchor: Anchor } | null>(null);
  const [editing, setEditing] = useState<{ rowID: string; anchor: Anchor } | null>(null);
  const onMenu = useMemo(() => (row: Block, el: HTMLElement) => setMenu({ rowID: row.id, anchor: el }), []);
  const onEditTitle = useMemo(() => (row: Block, el: HTMLElement) => setEditing({ rowID: row.id, anchor: el }), []);
  // Telefon: Karte anheben und mit dem Finger in eine andere Spalte oder an eine andere Stelle ziehen, derselbe Schritt wie mit der Maus.
  const phone = useContext(PhoneRows);
  const boardRef = useRef<HTMLDivElement>(null);
  const [touch, setTouch] = useState<TouchDrop | null>(null);
  const [note, setNote] = useState<NoteAction | null>(null);
  const [deleted, setDeleted] = useState<Deleted | null>(null);
  const onSorted: OnSorted = (rowID, to) => { setDeleted(null); setNote(sortedNote(store, db, view, result, rowID, to)); };
  const lift = (card: HTMLElement): RowSort => {
    const rowID = card.dataset.rowId!, home = card.closest<HTMLElement>(".dbui-board-col");
    const from = home?.dataset.groupId ?? "", lane = home?.dataset.laneId;
    let last: (TouchDrop & { after: string | undefined }) | null = null;
    return {
      move(x, y) {
        const at = document.elementFromPoint(x, y), col = at?.closest<HTMLElement>(".dbui-board-col");
        if (!col || !boardRef.current?.contains(col)) return;
        const over = at!.closest<HTMLElement>("[data-row-id]");
        const cards = [...col.querySelectorAll<HTMLElement>("[data-row-id]")];
        const r = over?.getBoundingClientRect();
        const next = over && r ? (y < r.top + r.height / 2 ? over : cards[cards.indexOf(over) + 1]) : undefined;
        const t = { groupID: col.dataset.groupId!, laneID: col.dataset.laneId, before: next?.dataset.rowId ?? null, after: cards.filter((c) => c !== card).at(-1)?.dataset.rowId };
        if (last && last.groupID === t.groupID && last.laneID === t.laneID && last.before === t.before) return;
        last = t;
        setTouch(t);
      },
      drop() {
        setTouch(null);
        if (!last || last.before === rowID) return;
        if (view.sorts?.length && last.groupID === from && last.laneID === lane) {
          const by = last.before ?? last.after;
          if (by) onSorted(rowID, { rowID: by, side: last.before ? "before" : "after" });
          return;
        }
        const position = view.sorts?.length ? undefined : last.before ? { before: last.before } : last.after ? { after: last.after } : undefined;
        if (lanes && lane !== undefined && last.laneID !== undefined) moveRowToCell(store, rowID, { propertyID: gp.id, from, to: last.groupID }, { propertyID: lanes.prop.id, from: lane, to: last.laneID }, position);
        else moveRowToGroup(store, rowID, gp.id, from, last.groupID, position);
      },
      cancel() { setTouch(null); },
    };
  };
  // Mehrere Karten auf einmal, Spalte für Spalte wie zu sehen; am Telefon hält man die Karte zum Verschieben.
  const order = useCallback(() => [...new Set(groups.flatMap((g) => g.rows.map((r) => r.id)))], [groups]);
  const markDone = (ids: string[]) => {
    const n = completeRows(store, db, ids);
    pick.clear();
    setDeleted(null);
    if (n) setNote({ text: completedNote(n), label: "Undo", run: undoThis(store) });
  };
  // Bahnen und eingebettete Spalten stehen ganz im DOM: ⇧ nimmt sie, wie sie gezeichnet sind (zugeklappte Bahnen und Karten
  // hinter „Load more“ fehlen). Sonst zeichnet jede Spalte nur ihren Ausschnitt, dann zählt die Liste.
  const inline = useContext(InlineView);
  const shown = (root: HTMLElement): RowSpot[] => (lanes || inline ? drawnSpots(root) : groups.flatMap((g) => g.rows.map((r) => ({ id: r.id, group: g.id }))));
  const pick = useRowPick(order, shown, !locked && !phone, checkable(store, db) ? markDone : undefined);
  useRowGestures(boardRef, phone ? { row: ".dbui-card[data-row-id]", ghost: "dbui-root", free: true, at: (el) => (locked || isAppProperty(store, db, gp.id) || lanes && isAppProperty(store, db, lanes.prop.id) ? {} : { lift: () => lift(el) }) } : undefined);
  const hidden = view.groupBy?.hiddenGroups ?? [];
  const hiddenNames = hidden.map((id) => ({ id, name: id === "" ? `No ${gp.name}` : gp.options?.find((o) => o.id === id)?.name ?? id }));
  // Ausgeblendete Gruppen sind Werkzeuge, keine weitere Statusspalte. Im Laufboard stehen
  // sie unter den Spalten, auch wenn gerade alle fünf Statuswerte vorkommen.
  const runs = !phone && !lanes && hasAppRows(store, db);
  const hiddenGroups = hiddenNames.length > 0 && (
    <section className={runs ? "based-tools" : "dbui-board-hidden"} aria-label="Hidden groups"
      style={runs ? { marginInline: "var(--dbui-inset)", marginBottom: "var(--space-3)" } : undefined}>
      <span className="dbui-field-label">Hidden groups</span>
      {hiddenNames.map((h) => (
        <button key={h.id} type="button" className="dbui-btn ghost small" disabled={locked} onClick={() => setGroupHidden(store, view.id, h.id, false)}>
          <Icon name="eye" size={14} /><span className="dbui-clip" data-tip={h.name}>{h.name}</span>
        </button>
      ))}
    </section>
  );
  const menuRow = menu ? store.blocks.get(menu.rowID) : undefined;
  const editRow = editing ? store.blocks.get(editing.rowID) : undefined;
  const title = db.properties.find((p) => p.type === "title") ?? { id: "title", name: "Name", type: "title" };
  // 11. 12. 2026: Reichen die Spalten über den Rand, blendet die Kante aus – man sieht, dass es seitlich weitergeht.
  const more = useScrollEdges(boardRef);
  return (
    <Picked.Provider value={pick.has}>
    <div className="dbui-board-wrap" {...pick.props}>
    {pick.ids.length ? <SelectionBar ids={pick.ids} onClear={pick.clear} onDeleted={(d) => { setNote(null); setDeleted(d); }} onDone={markDone} />
      : note ? <GestureNote note={note} onDone={() => setNote(null)} /> : deleted ? <DeletedBar deleted={deleted} onDone={() => setDeleted(null)} /> : null}
    {/* Im Laufboard fehlen die Anlegeknöpfe. So passen alle fünf Zustände neben die Leisten. */}
    <div className={"dbui-board" + (lanes ? " lanes" : "")} style={runs ? { columnGap: "var(--space-3)" } : undefined} data-testid="board" onKeyDown={cardKeys} ref={boardRef} data-more-left={more.left ? "" : undefined} data-more-right={more.right ? "" : undefined}>
      {/* Die Spalte „No …“ steht nur da, wenn etwas drin liegt – leer nimmt sie dem Board den ersten Platz weg. */}
      {lanes ? <Lanes view={view} gp={gp} props={props} prop={lanes.prop} lanes={lanes.lanes} onMenu={onMenu} onEditTitle={onEditTitle} onSorted={onSorted} touch={touch} />
        : groups.filter((g) => g.id !== "" || g.rows.length > 0).map((g) => <Column key={g.id} group={g} gp={gp} view={view} props={props} onMenu={onMenu} onEditTitle={onEditTitle} onSorted={onSorted} touch={touch} />)}
      {!runs && hiddenGroups}
      {menu && menuRow && <RowMenu row={menuRow} anchor={menu.anchor} onClose={() => setMenu(null)} />}
      {editing && editRow && <CellEditor row={editRow} prop={title} anchor={editing.anchor} onClose={() => setEditing(null)} />}
    </div>
    {runs && hiddenGroups}
    </div>
    </Picked.Provider>
  );
}
