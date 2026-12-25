// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Liste einer Datenbank, die das System zeichnet (iPhone-App, SwiftUI). Abfrage, Gruppen, neue Zeilen und jede Änderung
// laufen wie in der gezeichneten Liste (List.tsx); hier entsteht daraus eine Beschreibung ohne Aussehen. Die Shell
// schickt sie an die Hülle (`renderSystemList`, apps/web/src/mobile/NativeList.tsx).
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  cellText, completionOf, deleteRows, duplicateRow, formatDateShort, formatValue, isCompleted, moveRow, moveRowToGroup, pv, setCompleted, setTaskRepeat, setValue, TASK_REPEATS, valueCase,
  type Block, type Database, type DatabaseView, type DateValue, type PropertySchema, type QueryEngine, type TaskRepeat,
} from "@based/core";
import type { CircleState } from "@based/ui";
import { RowNoun, ShellSlots, useDB } from "../context.js";
import { circleOfOption } from "../ui.js";
import { dueLabel } from "../logic/due.js";
import { scoped } from "../logic/filters.js";
import { pickOption, rowCommands, stopWaiting } from "../logic/rowCommands.js";
import { rowTitle } from "../logic/rowTitle.js";
import { fromInputValue, storedDate, storedFiles, toInputValue, withDate } from "../logic/values.js";
import { useQuery } from "../ViewBody.js";
import { cardProperties, groupProperty, hasValue, useAddRow, type NoteAction } from "./shared.js";

export interface SystemChoice { id: string; label: string; on: boolean }
export interface SystemCommand {
  id: string; label: string;
  /** Unterpunkte; `run` bekommt den gewählten. */
  choices?: SystemChoice[];
  /** Ein Tag wird gewählt („2026-12-25“, leer: noch keiner); `run` bekommt ihn, leer löscht ihn. */
  day?: string;
  /** Woran man sie erkennt, wenn die Kennung es nicht sagt. */
  kind?: "status" | "priority";
  danger?: true;
  /** Seite, auf der die Handlung auch gewischt wird; `leaves`: danach ist die Zeile nicht mehr in dieser Liste. */
  edge?: "leading" | "trailing"; leaves?: true;
  run: (value: string) => void;
}
export interface SystemRow {
  id: string; title: string; icon?: string; detail?: string; due?: { text: string; tone: "late" | "today" | undefined };
  /** Gesetzt bei Aufgaben: das Kästchen vor dem Namen. */
  done?: boolean;
  commands: SystemCommand[];
}
export interface SystemGroup { id: string; title: string | undefined; /** Stand einer Statusgruppe, wie ihn der Kreis davor zeigt. */ state?: CircleState; count: number; open: boolean; rows: SystemRow[] }
export interface SystemListProps {
  noun: readonly [string, string];
  /** Untereinander oder als Spalten nebeneinander. */
  layout: "list" | "board";
  views: { id: string; name: string; type: string; on: boolean }[];
  /** Werkzeuge der Ansicht (Filter, Sort …): Sie öffnen die Blätter, die es auch im Browser gibt. */
  tools: { id: string; label: string; icon: string; on: boolean; run: () => void }[];
  groups: SystemGroup[];
  /** Es gibt mehr Zeilen, als hier stehen. */
  more: boolean;
  count: number;
  locked: boolean;
  /** Zeilen lassen sich an eine andere Stelle ziehen (keine Sortierung). */
  sortable: boolean;
  searching: boolean;
  note: NoteAction | undefined;
  /** Steigt, wenn ein Knopf außerhalb der Liste („New task“) das Feld für eine neue Zeile öffnen will. */
  entry: number;
  onView: (id: string) => void;
  onSearch: (text: string) => void;
  onOpen: (rowID: string) => void;
  onCheck: (rowID: string, done: boolean) => void;
  onToggle: (groupID: string) => void;
  /** `top`: aus dem Feld über der Liste. Dort landet die Zeile auch, die nächste gleich darunter. */
  onAdd: (title: string, groupID: string | null, top: boolean) => void;
  onMove: (rowID: string, to: { before: string } | { after: string } | undefined, groupID: string | null) => void;
  onMore: () => void;
}

/** So viele Zeilen gehen auf einmal an die Hülle; am Ende der Liste kommen die nächsten. */
const PAGE = 150;
const NOTE_MS = 6000;

/** Wert eines Feldes als kurzer Text, wie ihn eine Zeile unter dem Namen zeigt; leer, wenn es nichts zu sagen gibt. */
export function fieldText(engine: QueryEngine, db: Database, row: Block, p: PropertySchema): string {
  if (p.type === "button" || !hasValue(row, p)) return "";
  if (p.type === "files") return storedFiles(row, p).map((f) => f.name).join(", ");
  const v = engine.value(row, p, db);
  if (v.t === "empty") return "";
  if (v.t === "bool") return v.v ? p.name : "";
  if (v.t === "date") return formatDateShort(v.v, p);
  if (v.t === "list") return v.v.map((x) => cellText(engine.store, x)).filter(Boolean).join(", ");
  return formatValue(engine, v, p);
}

/** Ein anderer Tag, sonst dasselbe Datum: Uhrzeit und Dauer bleiben. */
export function onDay(d: DateValue | undefined, day: string): DateValue | undefined {
  const start = fromInputValue(d?.includeTime ? `${day}T${toInputValue(d.start, true).slice(11)}` : day);
  if (start === undefined) return undefined;
  if (d?.end === undefined) return withDate(d, { start });
  if (d.includeTime) return withDate(d, { start, end: d.end + start - d.start });
  // Ganze Tage zählen als Tage: Über die Umstellung der Uhr hinweg wären es sonst eine Stunde zu viel oder zu wenig.
  const noon = (s: number) => Date.parse(toInputValue(s, false) + "T12:00:00Z") / 86_400_000;
  const end = new Date(Date.parse(day + "T12:00:00Z") + (noon(d.end) - noon(d.start)) * 86_400_000).toISOString().slice(0, 10);
  return withDate(d, { start, end: fromInputValue(end)! });
}

export function SystemList({ view, search, onSearch, views, onView, tools, entry }: {
  view: DatabaseView; search: string; onSearch: (text: string) => void; entry: number;
} & Pick<SystemListProps, "views" | "onView" | "tools">): ReactNode {
  const { store, db, engine, version, locked, scope, onOpenPage, rowActions } = useDB();
  const { renderSystemList } = useContext(ShellSlots);
  const noun = useContext(RowNoun) ?? ["page", "pages"];
  const result = useQuery(view, search);
  const addRow = useAddRow(view);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const [note, setNote] = useState<NoteAction>();
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(undefined), NOTE_MS);
    return () => clearTimeout(t);
  }, [note]);
  const above = useRef<{ entry: number; id: string }>(undefined);
  const undoable = (text: string) => setNote({ text, label: "Undo", run: () => { store.undo(); setNote(undefined); } });

  const props = useMemo(() => cardProperties(view, db), [view, db]);
  const completion = useMemo(() => completionOf(db), [db]);
  const group = groupProperty(db, view);
  const date = props.find((p) => p.type === "date");
  const filtered = !!scoped(view, scope).filter?.items.length || !!view.groupBy;

  const check = (rowID: string, done: boolean, stay: boolean) => {
    // Abgehakt bleibt die Zeile stehen, auch wenn die Ansicht Erledigtes ausblendet (wie in der gezeichneten Liste).
    if (stay) engine.keep(scoped(view, scope), rowID);
    setCompleted(store, rowID, completion!, done);
    if (done) undoable("Completed"); else setNote(undefined);
  };

  const describe = (row: Block): SystemRow => {
    const done = completion ? isCompleted(row, completion) : undefined;
    const status = completion ? valueCase(row.values?.[completion.property.id])?.[1] : undefined;
    // Das Kästchen sagt offen oder erledigt; der Status steht nur da, wenn er mehr sagt („In review“).
    const told = (p: PropertySchema) => p.id === date?.id && !!completion || completion !== undefined && p.id === completion.property.id && (done || status === completion.open);
    const detail = props.filter((p) => !told(p)).map((p) => fieldText(engine, db, row, p)).filter(Boolean).slice(0, 2).join(" · ");
    const when = date ? storedDate(row, date) : undefined;
    const icon = row.props?.icon, emoji = typeof icon === "string" ? icon : icon?.emoji;
    const can = rowCommands(store, db, row, locked);
    const dates = locked ? [] : db.properties.filter((p) => p.type === "date").sort((a, b) => Number(b.id === date?.id) - Number(a.id === date?.id)).slice(0, 2);
    const commands: SystemCommand[] = locked ? [] : [
      ...(completion ? [{ id: "check", label: done ? "Reopen" : "Complete", edge: "trailing" as const, ...(filtered ? { leaves: true as const } : {}), run: () => check(row.id, !done, false) }] : []),
      ...dates.map((p, i): SystemCommand => {
        const d = storedDate(row, p);
        return { id: "day:" + p.id, label: p.name, day: d ? toInputValue(d.start, false) : "", ...(i === 0 ? { edge: "leading" as const } : {}), run: (day) => {
          const next = day ? onDay(storedDate(store.blocks.get(row.id) ?? row, p), day) : null;
          if (next !== undefined) setValue(store, row.id, p.id, next && pv("date", next));
        } };
      }),
      ...can.picks.map((pick): SystemCommand => ({ id: "pick:" + pick.prop.id, label: pick.prop.name, ...(pick.prop.type === "status" ? { kind: "status" as const } : pick.prop.name === "Priority" ? { kind: "priority" as const } : {}), choices: (pick.prop.options ?? []).map((o) => ({ id: o.id, label: o.name, on: o.id === pick.current })), run: (id) => pickOption(store, row.id, pick, id) })),
      ...(can.repeat ? [{ id: "repeat", label: "Repeat", choices: [{ id: "", label: "Never", on: !can.repeat.current }, ...TASK_REPEATS.map((r) => ({ id: r, label: r, on: r === can.repeat!.current }))], run: (rule: string) => setTaskRepeat(store, row.id, (rule || undefined) as TaskRepeat | undefined) }] : []),
      ...(can.waits?.ids.slice(0, 4).map((id): SystemCommand => ({ id: "wait:" + id, label: `Stop waiting for “${rowTitle(store.blocks.get(id)!)}”`, run: () => stopWaiting(store, row.id, can.waits!, id) })) ?? []),
    ];
    const shared = rowActions?.menu?.(row.id) ?? [];
    // Was jedes Objekt kann (verknüpfen, Link kopieren …), steht gesammelt: Das Menü bleibt kurz, „Delete“ in Sicht.
    if (shared.length > 2) commands.push({ id: "more", label: "More", choices: shared.map((a, i) => ({ id: String(i), label: a.label, on: false })), run: (i) => shared[Number(i)]?.run() });
    else commands.push(...shared.map((a, i): SystemCommand => ({ id: "shared:" + i, label: a.label, run: a.run })));
    if (!locked) commands.push({ id: "duplicate", label: "Duplicate", run: () => { duplicateRow(store, row.id); } },
      { id: "delete", label: "Delete", danger: true, leaves: true, ...(completion ? {} : { edge: "trailing" as const }), run: () => { deleteRows(store, [row.id]); undoable("Deleted"); } });
    return { id: row.id, title: rowTitle(row), ...(emoji ? { icon: emoji } : {}), ...(detail ? { detail } : {}), ...(when && completion ? { due: dueLabel(when, date) } : {}), ...(done === undefined ? {} : { done }), commands };
  };

  // `version`: Texte aus Formeln und Relationen ändern sich, ohne dass sich das Ergebnis der Abfrage ändert.
  const { groups, more } = useMemo(() => {
    const board = view.type === "board";
    let left = limit;
    // Auf dem Board hat jede Spalte ihre eigene Grenze, sonst bliebe die letzte leer.
    const take = (rows: Block[]) => { const some = rows.slice(0, left); if (!board) left -= some.length; return some.map(describe); };
    // Auf dem Board steht die Spalte „No …“ nur da, wenn etwas drin liegt, und jede Spalte ist offen.
    const list: SystemGroup[] = result.groups
      ? result.groups.filter((g) => !board || g.id !== "" || g.rows.length > 0).map((g) => {
        const open = board || !closed.has(g.id), option = group?.type === "status" ? group.options?.find((o) => o.id === g.id) : undefined;
        return { id: g.id, title: g.title, ...(option ? { state: circleOfOption(group!, option) } : {}), count: g.rows.length, open, rows: open ? take(g.rows) : [] };
      })
      : [{ id: "", title: undefined, count: result.rows.length, open: true, rows: take(result.rows) }];
    return { groups: list, more: list.some((g) => g.open && g.count > g.rows.length) };
  }, [result, version, view, group, closed, limit, props, completion, locked, rowActions]);

  if (!renderSystemList) return null;
  return renderSystemList({
    noun, layout: view.type === "board" ? "board" : "list", views, onView, tools, groups, more, locked, note, entry, count: result.rows.length, searching: search !== "",
    sortable: !locked && !view.sorts?.length && !search,
    onSearch, onOpen: (id) => onOpenPage?.(id), onCheck: (id, done) => check(id, done, true),
    onToggle: (id) => setClosed((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; }),
    onAdd: (title, groupID, top) => {
      const after = above.current?.entry === entry ? above.current.id : undefined;
      const id = addRow(result.groups ? groupID : null, { title, ...(top ? { position: after && store.blocks.has(after) ? { after } : "start" as const } : {}) });
      if (top && id) above.current = { entry, id };
    },
    onMove: (rowID, to, groupID) => {
      const from = result.groups?.find((g) => g.rows.some((r) => r.id === rowID))?.id;
      if (group && groupID !== null && from !== undefined && from !== groupID) moveRowToGroup(store, rowID, group.id, from, groupID, view.sorts?.length ? undefined : to);
      else if (to && !view.sorts?.length) moveRow(store, rowID, to);
    },
    onMore: () => setLimit((n) => n + PAGE),
  });
}
