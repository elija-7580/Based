// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Liste einer Datenbank in der iPhone-App (Elijá, 25.12.2026: „Die gesamte iPhone App gehört in Swift ui gebaut“).
// Was in der Liste steht und was eine Zeile kann, beschreibt packages/database-ui (layouts/SystemList.tsx); hier wird
// daraus der Teil `list` der Hülle. Gezeichnet in apps/mobile/ios/App/Screens/ListScreen.swift.
import type { SystemCommand, SystemGroup, SystemListProps } from "@based/database-ui";
import { BasedButton } from "@based/ui/astryx";
import { useDelivery } from "../database/useDelivery.js";
import { flushSync } from "react-dom";
import { editorClient } from "../editorSlot.js";
import { formScope, keptAnswers, useFormKeeper } from "./formDraft.js";
import { FIELD } from "./NativeFields.js";
import { picture } from "./nativePicture.js";
import { nativeRows, tickRow, useNativePart, type NativeAction, type NativeChoice, type NativeNote, type NativeSection } from "./nativeScreens.js";
import { checkLead, nativeViews } from "./nativeViews.js";
import { systemSymbol } from "./systemSymbols.js";

/** Was der Bereich um die Liste herum sagt. */
export interface NativeListFrame {
  /** Kennung der Seite: Jede Liste behält in der Hülle ihren eigenen Schirm samt Rollstand. */
  page: string;
  title: string; detail?: string | undefined; icon?: string | undefined;
  /** Geschwister dieses Bereichs (Tasks, Issues, Requests). */
  tabs?: readonly NativeChoice[] | undefined; tab?: string; onTab?: (id: string) => void;
  /** Ausschnitt für alle Ansichten (Projekt); der erste Eintrag zeigt alles. */
  scopes?: readonly NativeChoice[] | undefined; scope?: string; onScope?: (id: string) => void;
  /** Papierkorb, Sperre, Import (pageNotes.ts). */
  notes?: readonly NativeNote[]; onNote?: (note: string, button: string) => void;
  /** Ein Tipp auf den Titel ändert den Namen. Fehlt es, bleibt er stehen. */
  onRename?: (() => void) | undefined;
}

const VIEW: Record<string, string> = {
  list: "list.bullet", table: "tablecells", board: "rectangle.split.3x1", gallery: "square.grid.2x2", calendar: "calendar", timeline: "chart.bar.xaxis",
  chart: "chart.bar", dashboard: "rectangle.3.group", form: "list.clipboard", map: "map",
};
const TOOL: Record<string, string> = { filter: "line.3.horizontal.decrease", sort: "arrow.up.arrow.down", group: "rectangle.grid.1x2", settings: "slider.horizontal.3", table: "tablecells", list: "list.bullet", edit: "square.and.pencil", scale: "plus.magnifyingglass" };
const COMMAND: Record<string, string> = { check: "checkmark.circle", day: "calendar", pick: "tag", repeat: "repeat", wait: "hourglass", more: "ellipsis", status: "circle.lefthalf.filled", priority: "flag", duplicate: "plus.square.on.square", delete: "trash" };

/** Diese Seiten standen schon als Liste da: Solange sie wieder laden, bleibt ihr Schirm stehen, statt kurz leer zu sein. */
const seen = new Set<string>();
export const nativeListPage = (page: string) => (seen.has(page) ? { "data-native-page": "list:" + page } : {});

/** Jede Änderung, die sich zurücknehmen lässt, mit einer eigenen Zahl: „Completed“ steht auch da, wenn es schon die nächste ist. */
const noteIDs = new WeakMap<object, number>();
let noted = 0;
const noteID = (note: object) => { let id = noteIDs.get(note); if (id === undefined) noteIDs.set(note, id = ++noted); return id; };

const action = ({ id, label, kind, choices, day, danger, edge, leaves, run }: SystemCommand): NativeAction & { run: (value?: string) => void } => {
  const symbol = COMMAND[kind ?? id.split(":")[0]!] ?? systemSymbol(undefined, label);
  return { id, label, ...(symbol ? { symbol } : {}), ...(choices ? { choices: choices.map((c) => { const s = id === "more" ? systemSymbol(undefined, c.label) : undefined; return s ? { ...c, symbol: s } : c; }) } : {}), ...(day === undefined ? {} : { day }), ...(danger ? { danger } : {}), ...(edge ? { edge } : {}), ...(leaves ? { leaves } : {}), run: (value) => run(value ?? "") };
};

export function NativeList({ frame: around, list }: { frame: NativeListFrame; list: SystemListProps }) {
  const rows = nativeRows();
  const { noun, note, choose, within } = list;
  // Ein Widget ist ein Schirm für sich: Er schiebt sich über sein Dashboard und behält seinen Rollstand.
  const frame: NativeListFrame = within ? { page: `${around.page}/${within.id}`, title: within.title } : around;
  const rename = list.locked ? undefined : frame.onRename;
  const drawn = nativeViews(list, rows, useDelivery(list.form?.submitted ?? 0)), form = drawn.model.form?.submit && !drawn.model.form.done ? drawn.model.form : undefined;
  const answer = drawn.on["set"] as ((id: string, value: string | boolean, on?: boolean) => unknown) | undefined;
  const keeper = useFormKeeper(() => (form ? keptAnswers(formScope(form.title, frame.page), form.questions, (...v) => flushSync(() => { answer?.(...v); })) : []));
  const [one, many] = noun;
  const section = (g: SystemGroup): NativeSection => ({ id: g.id, ...(g.title === undefined ? {} : { title: g.title }), ...(g.state ? { state: g.state } : {}), count: g.count, open: g.open, rows: g.rows.map((r) => rows.row({
    id: r.id, title: r.title, ...(r.detail ? { detail: r.detail } : {}),
    ...(r.due ? { end: r.due.text, ...(r.done || !r.due.tone ? {} : { tone: r.due.tone === "late" ? "danger" as const : "needs" as const }) } : {}),
    ...(r.done === undefined ? r.icon ? { lead: { emoji: r.icon } } : {} : { lead: checkLead(r) }),
    ...(r.cover ? { cover: r.cover } : {}), ...(r.span ? { span: r.span } : {}), ...(r.cells ? { cells: r.cells } : {}),
  }, () => list.onOpen(r.id), r.commands.map(action))) });
  seen.add(frame.page);
  useNativePart("list", {
    page: frame.page, ...(list.layout === "list" || choose ? {} : { layout: list.layout }), title: frame.title, ...(frame.detail ? { detail: frame.detail } : {}), ...(frame.icon ? { icon: frame.icon } : {}), ...(rename ? { renames: true as const } : {}),
    ...(frame.tabs && frame.tabs.length > 1 ? { tabs: [...frame.tabs], tab: frame.tab ?? frame.tabs[0]!.id } : {}),
    ...(frame.scopes && frame.scopes.length > 1 ? { scopes: [...frame.scopes], scope: frame.scope ?? frame.scopes[0]!.id } : {}),
    views: list.views.map((v) => ({ id: v.id, label: v.name, on: v.on, ...(VIEW[v.type] ? { symbol: VIEW[v.type]! } : {}) })),
    tools: list.tools.map((t) => ({ id: t.id, label: t.label, on: t.on, ...(TOOL[t.icon] ?? TOOL[t.id] ? { symbol: (TOOL[t.icon] ?? TOOL[t.id])! } : {}), ...(t.choices ? { choices: t.choices } : {}) })),
    // Ein Board ohne Gruppe fragt gleich hier, wonach es sich ordnen soll: ein Tipp, und die Spalten stehen da.
    ...(choose || frame.notes?.length ? { notes: [...frame.notes ?? [], ...(!choose ? [] : [{ id: "ungrouped", title: "This board has no columns yet", lines: [choose.options.length ? "Choose what its columns stand for." : "Someone who can edit this database has to choose them."], symbol: "rectangle.split.3x1", buttons: [] }])] } : {}),
    sections: choose ? choose.options.length ? [{ id: "group-by", title: "Group by", rows: choose.options.map((p) => rows.row({ id: p.id, title: p.label, lead: { symbol: FIELD[p.type] ?? "circle" } }, () => choose.run(p.id))) }] : [] : list.groups.map(section),
    ...(list.lanes ? { lanes: list.lanes.map(({ groups, ...lane }) => ({ ...lane, sections: groups.map(section) })) } : {}), ...(list.columns ? { columns: list.columns } : {}),
    ...(list.searching ? { searching: true as const } : {}), ...(list.more ? { more: true as const } : {}), ...(list.sortable ? { sortable: true as const } : {}),
    ...(list.locked || choose || drawn.closed ? {} : { create: { label: list.month && one === "page" ? `Add to ${frame.title}` : `New ${one}`, rev: list.entry } }),
    ...(list.month ? { month: { day: list.month.day, today: list.month.today, weekStart: list.month.weekStart, marks: list.month.marks } } : {}), ...(list.axis ? { axis: list.axis } : {}), ...(list.cards ? { cards: list.cards } : {}), ...drawn.model,
    ...(note ? { note: { text: note.text, button: note.label, id: noteID(note) } } : {}),
    ...(list.empty ? { empty: { ...list.empty, ...(list.searching || !VIEW[list.layout] ? {} : { symbol: VIEW[list.layout]! }) } } : list.count || list.month || choose ? {} : { empty: list.searching ? { title: "No results", text: `No ${one} matches your search.` } : { title: `No ${many}`, text: list.locked ? `This view has no ${many}.` : drawn.closed ? "" : `Tap the pencil to add ${/^[aeiou]/.test(one) ? "an" : "a"} ${one}.` } }),
  }, {
    ...rows.on,
    view: list.onView, tool: (id: string, value?: string) => list.tools.find((t) => t.id === id)?.run(value ?? ""), search: list.onSearch,
    tab: (id: string) => frame.onTab?.(id), scope: (id: string) => frame.onScope?.(id), rename: () => rename?.(), button: (note: string, pressed: string) => frame.onNote?.(note, pressed),
    check: (id: string, done: boolean) => { const run = list.onCheck; tickRow(id, () => run(id, done)); }, cell: list.onCell, toggle: list.onToggle, more: (cell?: string) => list.onMore(cell || undefined), note: (id?: number) => { if (note && (id === undefined || id === noteID(note))) note.run(); },
    // `true`: Die Zeile ist angelegt. Sonst behält die Hülle, was geschrieben wurde.
    add: (title: string, groupID: string, top?: boolean) => !list.locked && !!title.trim() && list.onAdd(title.trim(), groupID, top === true),
    // Eine Karte kann noch in der Luft sein, wenn die Datenbank gesperrt wird.
    move: (id: string, at: string, side: "before" | "after", groupID: string, from?: string) => list.locked && !list.sortable ? undefined : list.onMove(id, !at ? undefined : side === "before" ? { before: at } : { after: at }, groupID, from || undefined),
    day: (day: number) => list.month?.onDay(day), month: (day: number) => list.month?.onMonth(day), image: picture,
    refresh: () => editorClient()?.syncNow(),
    // Zuletzt: Die Karte lädt mit `more` ihre Zeilen ohne Ort nach.
    ...drawn.on, ...(form ? { set: (id: string, value: string | boolean, on?: boolean) => { keeper.hand(id); return answer?.(id, value, on); } } : {}),
  });
  return <><div hidden data-native-page={"list:" + frame.page} />{within ? <span data-native-back=""><BasedButton label={`Back to ${within.back}`} onClick={within.onBack} /></span> : null}</>;
}
