// BSD-155: Einstieg – eine Datenbank mit ihren Ansichten als Tabs, Filter-Chips, Sortierung, Suche,
// Ansichts-Einstellungen und „New“. Eingehängt in Seiten (inline) oder als ganze Seite.
import type { AutofillWriter } from "./logic/autofill.js";
import { autoFillCandidates, autoFillCell, autoFillProperties } from "./logic/autofill.js";
import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  taskListGroup, WORKSPACE_TASKS_DATABASE_ID,
  addRow, addRowOnDay, addTemplate, addView, calendarDateProperty, calendarEndProperty, dbops, plainText, today, setDatabaseTitle, viewsForBlock,
  type Block, type DatabaseView as View, type WorkspaceStore, type FilterGroup,
} from "@based/core";
import { hasAppRows } from "./logic/appRows.js";
import { dropDraft, keepDraft, noteDraft } from "./logic/draftRow.js";
import { joinUndo, undoOwner } from "./logic/undoOwner.js";
import { DBContext, INLINE_PAGE_SIZE, ClearSearch, OwnFilters, RowNoun, TypeToEdit, InlineView, PhoneRows, ShellSlots, useDatabaseContext, useDB, type Assignable, type CellDrafts, type DatabaseSource, type FileHost, type FormRenderProps, type MentionHost, type RelationSource, type RowActions } from "./context.js";
import { countConditions, describeCondition, topConditions } from "./logic/filters.js";
import { openModeOf, parsePeek, peekPosition, peekShortcut, restorePeek, rowOrder, serializePeek, type OpenMode, type PeekState } from "./logic/peek.js";
import { FilterEditor } from "./menus/FilterEditor.js";
import { SortEditor } from "./menus/SortEditor.js";
import { BasedButton, BasedToolbar, visibleKeys } from "@based/ui/astryx";
import { TableHistoryContext, visits, scrollers, type TableHistory } from "./tableVisit.js";
import "./work.css";
import { GroupSection, supportsGrouping, ViewSettings } from "./menus/ViewSettings.js";
import { groupProperty, newRowValues } from "./layouts/shared.js";
import { composing, Icon, MenuItem, Popover, VIEW_ICONS, type Anchor } from "./ui.js";
import { scoped } from "./logic/filters.js";
import type { SystemListProps } from "./layouts/SystemList.js";
import { systemDraws, SystemView, type SystemPlace } from "./layouts/SystemViews.js";
import { useQuery, ViewBody } from "./ViewBody.js";
import { useScrollEdges } from "./scrollEdges.js";
import { useControlFocus } from "./controlFocus.js";

/** Was die Hülle eines Peeks (Drawer/Dialog der Shell) braucht. Gerendert wird im DBContext der Datenbank. */
export interface PeekRenderProps {
  store: WorkspaceStore;
  rowID: string;
  /** Die Zeile; `undefined`, wenn sie inzwischen gelöscht wurde. */
  row: Block | undefined;
  mode: Exclude<OpenMode, "fullPage">;
  /** Stelle in der Ansicht (0-basiert, -1 = nicht mehr in der Ansicht) und Anzahl der Zeilen der Ansicht. */
  index: number;
  total: number;
  onPrev: (() => void) | undefined;
  onNext: (() => void) | undefined;
  onClose: () => void;
  /** „Open as full page“; `undefined`, wenn die Shell keine Seiten öffnen kann. */
  onOpenFull: (() => void) | undefined;
  locked: boolean;
}

/** Zeilen als Peek öffnen: Hülle der Shell, Speicher fürs Neuladen, Ausnahme (z. B. ⌘-Klick → neuer Tab). */
export interface PeekOptions {
  render: (p: PeekRenderProps) => ReactNode;
  storage?: { get(): string | null; set(value: string | null): void } | undefined;
  /** `true`: diese Zeile nicht als Peek, sondern direkt über `onOpenPage` öffnen. */
  bypass?: (() => boolean) | undefined;
}

export interface DatabaseViewProps {
  historyEntry?: object | undefined;
  /** The current toolbar's create action, including its scope, templates and write protection. */
  createRowRef?: import("react").RefObject<(() => boolean) | null> | undefined;
  store: WorkspaceStore;
  databaseID: string;
  /** Anfangs (bzw. von außen gesteuert) gezeigte Ansicht; sonst die erste Ansicht des Blocks. */
  viewID?: string | undefined;
  /** Ansicht, mit der es losgeht, wenn weder `viewID` noch der Verlauf eine nennt (z. B. die zuletzt gewählte). */
  startView?: string | undefined;
  /** Block, dessen Ansichten als Tabs erscheinen (verknüpfte Ansicht); Standard: der Block der Datenbank. */
  blockID?: string | undefined;
  /** Zeile/Seite öffnen (Titel, Relationen, Karten). */
  onOpenPage?: ((rowID: string) => void) | undefined;
  /** Der Nutzer hat eine andere Ansicht gewählt (zum Merken in der Shell). */
  onViewChange?: ((viewID: string) => void) | undefined;
  /** Agent-Strich: Standard ist `updatedBy` „agent…“/„based“. */
  isAgentEdit?: ((row: Block) => boolean) | undefined;
  /** BSD-208: Asset-Speicher für Datei-Uploads in der Files-&-Media-Property; ohne: nur Links. */
  files?: FileHost | undefined;
  /** BSD-225 Teil 2: Modell für „Autofill with AI“ im Property-Menü (fehlt = kein Menüpunkt). */
  ai?: AutofillWriter | undefined;
  /** BSD-216: andere Datenbanken als Dashboard-Quelle. */
  databases?: DatabaseSource | undefined;
  /** BSD-216: bekannte Personen (Namen) für die Personen-Auswahl. */
  people?: (() => Promise<string[]>) | undefined;
  /** Agenten und Squads als Zuständige in Personen-Feldern (Aufgaben-Tracker). */
  assignees?: (() => readonly Assignable[]) | undefined;
  /** BSD-666: Zeilen von Relationszielen, die der Store nur teilweise führt (Picker); ohne: der Store selbst. */
  relations?: RelationSource | undefined;
  /** Abnahme G-3: Objekt-Auswahl und Adressen der Shell für „@“ in Textzellen; ohne: Textzellen bleiben reiner Text. */
  mentions?: MentionHost | undefined;
  cellDrafts?: CellDrafts | undefined;
  /** Erster Wochentag für Kalender und Timeline (0 = Sonntag … 6 = Samstag) aus den App-Einstellungen; sonst aus dem Locale. */
  weekStart?: number | undefined;
  /** BSD-213: Sammelaktionen der Shell für ausgewählte Zeilen (in Tabs öffnen, Links kopieren). */
  rowActions?: RowActions | undefined;
  /** Nur lesen (zusätzlich zur Sperre der Datenbank). */
  readOnly?: boolean | undefined;
  /** Zusätzlicher Filter von außen für alle Ansichten (z. B. ein gewähltes Projekt); ändert die Ansichten nicht. */
  scope?: FilterGroup | undefined;
  excludeRows?: ReadonlySet<string> | undefined;
  /** Titel der Datenbank über den Tabs zeigen (Standard: ja). */
  showTitle?: boolean | undefined;
  /** Höhe des Ganzen (Standard 100 % des Elternelements); die Ansicht scrollt darin. */
  height?: number | string | undefined;
  /**
   * BSD-255: inline in einer Seite – kein Rahmen, kein eigener senkrechter Scroller in Tabelle (Zeilen mit „Load more“),
   * Werkzeuge erst beim Überfahren, „Open as full page“ über `onOpenPage(blockID)`. Andere Ansichten behalten eine Höhe.
   */
  inline?: boolean | undefined;
  className?: string | undefined;
  /** Formular-Ansicht aus dem Komponenten-Baukasten der Shell (Astryx); ohne das ein Hinweis. */
  renderForm?: ((p: FormRenderProps) => ReactNode) | undefined;
  /** iPhone-App: Listen dieser Datenbank zeichnet das System (nur ganze Seiten am Telefon). */
  renderSystemList?: ((p: SystemListProps) => ReactNode) | undefined;
  /** Zeilen als Side/Center Peek öffnen (je Ansicht „Open pages in“); ohne das öffnet alles über `onOpenPage`. */
  peek?: PeekOptions | undefined;
  /** Wie die Einträge heißen, Einzahl und Mehrzahl („task“, „tasks“); Standard „page“, „pages“. */
  noun?: readonly [string, string] | undefined;
  /** `false`: Zeichen auf einer Tabellenzelle öffnen kein Feld (nur Enter und F2), siehe `TypeToEdit`. Standard `true`. */
  typeToEdit?: boolean | undefined;
  /** Handy (Elijá, 22. 12. 2026: „datenbanken wie bei notion“): eine Tabelle steht als Liste, die Ansicht wählt man in einer Pille. */
  phone?: boolean | undefined;
  /** Ein Board, dessen Spalten nicht nebeneinander passen, steht als Liste mit denselben Gruppen. Standard `false`. */
  narrowList?: boolean | undefined;
  /** `false`: ohne Werkzeuge (Filter, Sortierung, Spalten, New), nur die Reiter, wenn es mehrere Ansichten gibt. In eigenen Apps stellt man die Ansicht beim Bauen ein. Standard `true`. */
  tools?: boolean | undefined;
}

/** Breite in px, ab der ein Board mit `narrowList` seine Spalten zeigt (vier lesbare Karten). */
const NARROW_BOARD = 720;

/** Je Gerät und Ansicht: „Show as table“ am Handy. Die gemeinsame Ansicht bleibt, wie sie ist. */
const phoneTable = {
  key: (viewID: string) => "based.phoneTable." + viewID,
  get(viewID: string) { try { return localStorage.getItem(this.key(viewID)) === "1"; } catch { return false; } },
  set(viewID: string, on: boolean) { try { if (on) localStorage.setItem(this.key(viewID), "1"); else localStorage.removeItem(this.key(viewID)); } catch { /* nur für diese Sitzung */ } },
};

/** Passt das Board nicht (`narrowList`), steht es als Liste da: Zeichen und Standardname sagen das auch (Astra, 26.12.2026, Befund 56). */
const tabIcon = (v: View, listed: boolean) => VIEW_ICONS[listed && v.type === "board" ? "list" : v.type] ?? "table";
const tabName = (v: View, listed: boolean) => (listed && v.type === "board" && v.name === "Board" ? "List" : v.name);
/** Unbenannte Tabelle, die als Liste steht: sonst stünde „Table“ über einer Liste. */
const phoneViewName = (v: View, active: View, shown: string) => (v.id === active.id && shown === "list" && v.type === "table" && v.name === "Table" ? "List" : v.name);

/** Ansicht am Handy: eine Pille mit Name, darunter alle Ansichten, Tabelle oder Liste und „Add view“. */
function ViewPill({ views, active, shown, onSelect, onTable, onAdd }: { views: View[]; active: View; shown: string; onSelect: (id: string) => void; onTable: (on: boolean) => void; onAdd: ((a: Anchor) => void) | undefined }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const run = (f: () => void) => { setMenu(null); f(); };
  const name = (v: View) => phoneViewName(v, active, shown);
  return (
    <span ref={wrap} className="dbui-view-pill" data-testid="view-pill">
      <BasedButton label={name(active)} ariaLabel={`View: ${name(active)}`} icon={<Icon name={VIEW_ICONS[shown] ?? "table"} size={16} />} onClick={() => setMenu(wrap.current)} />
      <Icon name="chevronDown" size={14} />
      {menu && <Popover anchor={menu} onClose={() => setMenu(null)} role="menu" label="Views">
        {views.map((v) => <MenuItem key={v.id} icon={<Icon name={VIEW_ICONS[v.id === active.id ? shown : v.type] ?? "table"} />} selected={v.id === active.id} onClick={() => run(() => onSelect(v.id))}>{name(v)}</MenuItem>)}
        <div className="dbui-menu-sep" role="separator" />
        {active.type === "table" && <MenuItem icon={<Icon name={shown === "table" ? "list" : "table"} />} onClick={() => run(() => onTable(shown !== "table"))}>{shown === "table" ? "Show as list" : "Show as table"}</MenuItem>}
        {onAdd && <MenuItem icon={<Icon name="plus" />} onClick={() => run(() => { if (wrap.current) onAdd(wrap.current); })}>Add view</MenuItem>}
      </Popover>}
    </span>
  );
}

function toolKey(key: string, label: string) {
  const shortcut = "Alt+" + key;
  return { "data-db-command": "Key" + key, "aria-keyshortcuts": shortcut, "data-tip": label + " (" + visibleKeys(shortcut) + ")" };
}

/** Platz für den Knopf „More views“ in px (mit breiter Systemschrift). */
const MORE_WIDTH = 116;

/** Ansichten, die neben der gezeigten nicht in `room` passen; ohne Maße (kein Layout) keine. */
export function overflowing(tabs: readonly { id: string; width: number }[], active: string, room: number, button: number, gap: number): string[] {
  const total = tabs.reduce((n, t) => n + t.width + gap, 0);
  if (room <= 0 || total <= room + gap) return [];
  let left = room - button - gap - (tabs.find((t) => t.id === active)?.width ?? 0);
  let full = false;
  return tabs.filter((t) => {
    if (t.id === active) return false;
    full ||= left < t.width + gap;
    if (!full) left -= t.width + gap;
    return full;
  }).map((t) => t.id);
}

function Tabs({ views, active, onSelect, blockID, inline, onEdit, pill, listed = false }: { listed?: boolean | undefined; pill?: { shown: string; onTable: (on: boolean) => void } | undefined; views: View[]; active: View; onSelect: (id: string) => void; blockID: string; inline?: boolean | undefined; onEdit: (a: Anchor) => void }) {
  const { store, locked } = useDB();
  const [add, setAdd] = useState<Anchor | null>(null);
  // Inline mit nur einer Ansicht: kein einzelner Tab („Table“) – wie Notion; „+“ bleibt beim Überfahren erreichbar.
  const single = inline && views.length === 1;
  // 12. 12.: ganzseitig scrollen die Ansichten seitlich („+“ bleibt daneben stehen); die Kante blendet aus, die aktive bleibt im Blick.
  const barRef = useRef<HTMLDivElement>(null);
  const more = useScrollEdges(barRef, 4);
  // 25. 12. 2026: Was nicht ganz hineinpasst, steht mit Namen im Menü „More views“. Die übrigen Reiter liegen unsichtbar
  // außerhalb des Flusses, damit ihre Breite messbar bleibt.
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLSpanElement>(null);
  const [over, setOver] = useState<readonly string[]>([]);
  const [list, setList] = useState<Anchor | null>(null);
  const names = views.map((v) => v.id + tabName(v, listed)).join("\u0001");
  useLayoutEffect(() => {
    const row = rowRef.current, bar = barRef.current;
    if (inline || pill || !row || !bar) return;
    const measure = () => {
      const tabs = [...bar.querySelectorAll<HTMLElement>("[role=tab]")].map((el) => ({ id: el.dataset.viewId!, width: el.offsetWidth }));
      const gap = Number.parseFloat(getComputedStyle(bar).columnGap) || 0;
      const others = [...row.children].filter((el) => el !== bar && el !== moreRef.current).reduce((n, el) => n + (el as HTMLElement).offsetWidth + gap, 0);
      const next = overflowing(tabs, active.id, row.clientWidth - others, MORE_WIDTH, gap);
      setOver((cur) => (cur.join() === next.join() ? cur : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [active.id, names, inline, pill, locked]);
  // Als Pille gibt es keine Reiter: Was vorher nicht passte, gilt nicht weiter.
  const seen = views.filter((v) => !over.includes(v.id)), hidden = pill ? [] : views.filter((v) => over.includes(v.id));
  useLayoutEffect(() => {
    const bar = barRef.current;
    const tab = bar?.querySelector<HTMLElement>("[role=tab][aria-selected=true]");
    if (inline || !bar || !tab) return;
    const reveal = () => {
      const box = bar.getBoundingClientRect(), r = tab.getBoundingClientRect();
      if (r.left < box.left || r.right > box.right) bar.scrollLeft += r.left - box.left - Math.max(0, (box.width - r.width) / 2);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [active.id, inline]);
  return (
    <div ref={rowRef} className={"dbui-tabs" + (single ? " single" : "")}>
      {/* BSD-444: nur die Tabs im Tablist; „Add view“ steht daneben (display: contents hält das Layout) */}
      {pill && <ViewPill views={views} active={active} shown={pill.shown} onSelect={onSelect} onTable={pill.onTable} onAdd={locked ? undefined : setAdd} />}
      {!single && !pill && <div ref={barRef} className="dbui-contents" role="tablist" aria-label="Views" data-more-left={!inline && more.left ? "" : undefined} data-more-right={!inline && more.right ? "" : undefined}>{views.map((v) => (
        <button key={v.id} type="button" role="tab" className="dbui-tab" aria-selected={v.id === active.id} aria-haspopup="dialog" data-view-id={v.id} data-over={over.includes(v.id) ? "" : undefined} aria-hidden={over.includes(v.id) || undefined}
          {...(v.id === active.id ? toolKey("V", tabName(v, listed)) : { "data-tip": tabName(v, listed) })}
          onKeyDown={(e) => {
            if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const i = seen.indexOf(v);
            const next = seen[e.key === "Home" ? 0 : e.key === "End" ? seen.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + seen.length) % seen.length]!;
            onSelect(next.id);
            barRef.current?.querySelector<HTMLButtonElement>(`[data-view-id="${CSS.escape(next.id)}"]`)?.focus();
          }}
          onClick={(e) => { if (v.id === active.id) onEdit(e.currentTarget); else onSelect(v.id); }}
          onContextMenu={(e) => { e.preventDefault(); onSelect(v.id); onEdit(e.currentTarget); }}>
          <Icon name={tabIcon(v, listed)} size={14} />{tabName(v, listed)}
        </button>
      ))}</div>}
      {hidden.length ? <span ref={moreRef} className="dbui-more-views"><BasedButton label="More views" ariaLabel={`More views: ${hidden.length}`} variant="ghost" onClick={() => setList(moreRef.current)} /></span> : null}
      {list && hidden.length ? <Popover anchor={list} onClose={() => setList(null)} role="menu" label="More views" layoutKey={over.join()}>
        {hidden.map((v) => <MenuItem key={v.id} icon={<Icon name={tabIcon(v, listed)} />} onClick={() => {
          setList(null);
          onSelect(v.id);
          requestAnimationFrame(() => barRef.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus());
        }}>{tabName(v, listed)}</MenuItem>)}
      </Popover> : null}
      {!locked && !pill && <button type="button" className="dbui-icon-btn" aria-label="Add view" onClick={(e) => setAdd(e.currentTarget)}><Icon name="plus" size={14} /></button>}
      {add && (
        <Popover anchor={add} onClose={() => setAdd(null)} role="menu" label="Add view">
          {["table", "board", "list", "gallery", "chart", "dashboard", "calendar", "timeline", "form", "map"].map((t) => (
            <MenuItem key={t} icon={<Icon name={VIEW_ICONS[t] ?? "table"} />} testID={`add-view-${t}`} onClick={() => {
              const id = addView(store, blockID, t);
              setAdd(null);
              if (id) onSelect(id);
            }}>{t[0]!.toUpperCase() + t.slice(1)}</MenuItem>
          ))}
        </Popover>
      )}
    </div>
  );
}

/**
 * BSD-212: Vorlagen am „New“-Knopf (wie Notion): neue Seite aus einer Vorlage oder leer, Vorlage anlegen, bearbeiten
 * (öffnet sie wie eine Zeile), als Standard setzen, löschen. Vorlagen sind Zeilen mit `isTemplate` (nie in Ansichten).
 */
function TemplateMenu({ anchor, onClose, onNew }: { anchor: Anchor; onClose: () => void; onNew: (template: string) => void }) {
  const { store, db, onOpenPage } = useDB();
  const [editing, setEditing] = useState<string | null>(null);
  const templates = dbops.templatesOf(store, db.id);
  const def = db.defaultTemplateID && templates.some((t) => t.id === db.defaultTemplateID) ? db.defaultTemplateID : undefined;
  const open = (id: string) => { onClose(); onOpenPage?.(id); };
  const tpl = editing ? templates.find((t) => t.id === editing) : undefined;
  if (tpl) {
    const name = plainText(tpl.text) || "Untitled";
    return (
      <Popover anchor={anchor} onClose={onClose} className="dbui-property-menu" label={`Template ${name}`} role="menu">
        <MenuItem icon={<Icon name="chevronLeft" size={14} />} onClick={() => setEditing(null)}>{name}</MenuItem>
        <div className="dbui-menu-sep" role="separator" />
        <MenuItem onClick={() => open(tpl.id)}>Edit template</MenuItem>
        {def === tpl.id
          ? <MenuItem onClick={() => { dbops.setDefaultTemplate(store, db.id, undefined); setEditing(null); }}>Remove as default</MenuItem>
          : <MenuItem onClick={() => { dbops.setDefaultTemplate(store, db.id, tpl.id); setEditing(null); }}>Set as default</MenuItem>}
        <MenuItem danger onClick={() => { dbops.deleteTemplate(store, db.id, tpl.id); setEditing(null); }}>Delete template</MenuItem>
      </Popover>
    );
  }
  return (
    <Popover anchor={anchor} onClose={onClose} className="dbui-property-menu" label="Templates" role="menu">
      <MenuItem selected={!def} hint={!def ? "Default" : undefined} onClick={() => { onClose(); onNew(""); }}>Empty page</MenuItem>
      {templates.map((t) => (
        <div key={t.id} className="dbui-template-row">
          <MenuItem selected={def === t.id} hint={def === t.id ? "Default" : undefined} testID="template-item" onClick={() => { onClose(); onNew(t.id); }}>{plainText(t.text) || "Untitled"}</MenuItem>
          <button type="button" className="dbui-icon-btn" aria-label={`Template options for ${plainText(t.text) || "Untitled"}`} onClick={() => setEditing(t.id)}><Icon name="more" size={14} /></button>
        </div>
      ))}
      <div className="dbui-menu-sep" role="separator" />
      <MenuItem icon={<Icon name="plus" size={14} />} onClick={() => { const id = addTemplate(store, db.id); if (id) open(id); }}>New template</MenuItem>
    </Popover>
  );
}

function Toolbar({ createRowRef, view, search, setSearch, onNew, settingsRequest, onSettingsShown, onSelect, canDelete, noun }: {
  onSelect: (id: string) => void;
  canDelete: boolean;
  createRowRef?: DatabaseViewProps["createRowRef"];
  noun?: readonly [string, string] | undefined;
  view: View; search: string; setSearch: (s: string) => void; onNew: (template?: string) => void; settingsRequest?: Anchor | null; onSettingsShown?: () => void;
}) {
  const { store, db, engine, scope, locked, readOnly } = useDB();
  const [templates, setTemplates] = useState<Anchor | null>(null);
  const [filter, setFilter] = useState<Anchor | null>(null);
  const [group, setGroup] = useState<Anchor | null>(null);
  const inline = useContext(InlineView);
  const [sort, setSort] = useState<Anchor | null>(null);
  const [settings, setSettings] = useState<Anchor | null>(null);
  // Klick auf den aktiven Reiter und Rechtsklick auf jeden öffnen dieselben Ansichts-Einstellungen am Reiter (ein Menü, nicht zwei).
  useEffect(() => { if (settingsRequest) { if (!readOnly) setSettings(settingsRequest); onSettingsShown?.(); } }, [settingsRequest, onSettingsShown]);
  // „Filter“ im Menü einer Spalte legt die Bedingung an und öffnet sie hier gleich zum Ausfüllen (22.12.2026): sonst
  // stand oben nur ein halber Filter, und es sah aus, als wäre nichts passiert.
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = actions.current, root = el?.closest(".dbui-root");
    if (!el || !root) return;
    let frame = 0;
    const show = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setFilter([...el.querySelectorAll<HTMLElement>(".dbui-rules .dbui-chip")].at(-1) ?? el.querySelector<HTMLElement>("[aria-label=Filter]") ?? el));
    };
    root.addEventListener("dbui:filter", show);
    return () => { cancelAnimationFrame(frame); root.removeEventListener("dbui:filter", show); };
  }, []);
  const [searching, setSearching] = useState(search !== "");
  const result = useQuery(view, search);
  const chips = topConditions(view.filter);
  const nested = countConditions(view.filter) - chips.length;
  const sorts = view.sorts ?? [];
  const sortName = sorts[0] ? db.properties.find((p) => p.id === sorts[0]!.propertyID)?.name ?? "?" : "";
  const sortLabel = sorts.length > 1 ? `${sorts.length} sorts` : sorts[0] ? `${sortName} ${sorts[0]!.ascending ? "↑" : "↓"}` : "";
  const gp = groupProperty(db, view);
  const groups = useMemo(() => {
    if (!gp) return [];
    const opts = (gp.options ?? []).map((o) => ({ id: o.id, title: o.name }));
    if (["select", "status", "multiSelect"].includes(gp.type)) return [{ id: "", title: `No ${gp.name}` }, ...opts];
    // Ausgeblendete Gruppen fehlen im Ergebnis. In den Einstellungen stehen sie weiter, sonst käme man nicht an sie zurück.
    const all = (settings || group) && view.groupBy?.hiddenGroups?.length
      ? engine.run(scoped({ ...view, groupBy: { ...view.groupBy, hiddenGroups: [] } }, scope), search).groups : result.groups;
    return (all ?? []).map((g) => ({ id: g.id, title: g.title }));
  }, [gp, result, engine, scope, view, search, !!settings, !!group]);
  const live = noun?.[0] === "task" ? view : store.views.get(view.id) ?? view;
  const showsRows = view.type !== "dashboard";
  const isForm = view.type === "form";
  useImperativeHandle(createRowRef, () => () => {
    if (locked || !showsRows || isForm || hasAppRows(store, db)) return false;
    setSearch("");
    setSearching(false);
    onNew();
    return true;
  });
  return (
    <div className="dbui-actions" ref={actions}>
      {/* Die Anzahl steht nur da, wenn Suche oder Filter sie zur Antwort machen; vorgelesen wird sie immer. */}
      {showsRows && <span className={chips.length > 0 || nested > 0 || search.trim() ? "dbui-rowcount" : "dbui-rowcount dbui-sr"}><span className="dbui-data" aria-label="Pages in view">{result.rows.length.toLocaleString("en-US")}</span> {result.rows.length === 1 ? (noun?.[0] ?? "page") : (noun?.[1] ?? "pages")}</span>}
      {showsRows && (chips.length > 0 || nested > 0) && <div className="dbui-rules">
        {chips.map(({ condition }) => {
          const label = describeCondition(store, db, condition);
          return (
            <button key={condition.id} type="button" className="dbui-chip" data-testid="filter-chip" data-tip={label} disabled={readOnly} onClick={(e) => setFilter(e.currentTarget)} aria-label={`Filter: ${label}`}>
              {label}
            </button>
          );
        })}
        {nested > 0 && <button type="button" className="dbui-chip" disabled={readOnly} onClick={(e) => setFilter(e.currentTarget)}>+{nested} rules</button>}
      </div>}
      {showsRows && !readOnly && <button type="button" className="dbui-chip ghost" aria-label="Filter" {...toolKey("F", "Filter")} onClick={(e) => setFilter(e.currentTarget)}><Icon name="filter" size={14} /><span className="dbui-chip-label">Filter</span></button>}
      {showsRows && (!readOnly || sorts.length > 0) && <button type="button" disabled={readOnly} className={"dbui-chip " + (sorts.length ? "dbui-sorted" : "ghost")} aria-label={sorts.length ? undefined : "Sort"} {...toolKey("S", sorts.length ? "Sort " + sortLabel : "Sort")} onClick={(e) => setSort(e.currentTarget)}>
        <Icon name="sort" size={14} />{sorts.length ? <span className="dbui-sort-text">{sortLabel}</span> : <span className="dbui-chip-label">Sort</span>}
      </button>}
      {!inline && supportsGrouping(view.type) && (!readOnly || gp) && (
        <button type="button" disabled={readOnly} className={"dbui-chip dbui-group-tool" + (gp ? "" : " ghost")} aria-label="Group" {...toolKey("G", gp ? "Group by " + gp.name : "Group")} onClick={(e) => setGroup(e.currentTarget)}>
          <Icon name="group" size={14} /><span className="dbui-chip-label">{gp ? `Grouped by ${gp.type === "status" && gp.name === "Status" ? "status" : gp.name}` : "Group"}</span>
        </button>
      )}
      {group && <Popover anchor={group} onClose={() => setGroup(null)} className="dbui-view-settings" label="Grouping">
        <GroupSection view={live} groups={groups} />
      </Popover>}
      {showsRows && (searching
        ? <input className="dbui-input dbui-search" type="search" placeholder="Search" aria-label="Search this view" data-db-command="KeyL" value={search} autoFocus onChange={(e) => setSearch(e.target.value)}
            onBlur={() => { if (!search) setSearching(false); }} onKeyDown={(e) => { if (e.key === "Escape" && !composing(e)) { setSearch(""); setSearching(false); } }} />
        : <button type="button" className="dbui-icon-btn" aria-label="Search" {...toolKey("L", "Search")} onClick={() => setSearching(true)}><Icon name="search" size={14} /></button>)}
      {!readOnly && <button type="button" className="dbui-icon-btn" aria-label="View settings" onClick={(e) => setSettings(e.currentTarget)}><Icon name="settings" size={14} /></button>}
      {!locked && showsRows && !isForm && !hasAppRows(store, db) && (
        <span className="dbui-split">
          <button type="button" className="dbui-chip primary" {...toolKey("N", "New")} onClick={(e) => { if (e.detail < 2) onNew(); /* der zweite Klick eines Doppelklicks legt keine zweite Zeile an */ }}>New</button>
          <button type="button" className="dbui-chip primary dbui-split-more" aria-label="New page templates" aria-haspopup="menu" onClick={(e) => setTemplates(e.currentTarget)}><Icon name="chevronDown" size={14} /></button>
        </span>
      )}
      {templates && <TemplateMenu anchor={templates} onClose={() => setTemplates(null)} onNew={onNew} />}
      {locked && <span className="dbui-hint" role="status">Locked</span>}
      {filter && <FilterEditor key={live.id} view={live} anchor={filter} onClose={() => setFilter(null)} />}
      {sort && <SortEditor key={live.id} view={live} anchor={sort} onClose={() => setSort(null)} />}
      {settings && <ViewSettings key={live.id} view={live} anchor={settings} onClose={() => setSettings(null)} groups={groups} onSelect={onSelect} canDelete={canDelete} />}
    </div>
  );
}

function Title() {
  const { store, db, locked } = useDB();
  const [text, setText] = useState(plainText(db.title));
  useEffect(() => setText(plainText(db.title)), [db.title]);
  // Ein langer Titel bricht um (in schmalen Spalten wurde er sonst abgeschnitten): einzeiliges Textfeld, das mitwächst.
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    const fit = () => { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; };
    fit();
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fit);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [text]);
  return locked
    ? <h2 className="dbui-title">{text || "Untitled"}</h2>
    : <textarea ref={field} className="dbui-title" aria-label="Database title" placeholder="Untitled" value={text} rows={1} spellCheck={false}
        onChange={(e) => { const t = e.target.value.replace(/[\r\n]+/g, " "); setText(t); setDatabaseTitle(store, db.id, t); }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          // Enter verliert den Fokus nicht ins Leere: in der leeren Tabelle beginnt die erste Zeile (wie beim Titel der
          // vollen Seite), sonst steht der Fokus in der Tabelle.
          const root = e.currentTarget.closest(".dbui-root");
          const add = root?.querySelector("[data-row-id]") ? null : root?.querySelector<HTMLElement>(".dbui-new-row");
          const grid = root?.querySelector<HTMLElement>("[role$=grid]");
          if (add) add.click();
          else if (grid) grid.focus({ preventScroll: true });
          else e.currentTarget.blur();
        }} />;
}

/** Offener Peek: Reihenfolge laut seiner Ansicht (nur gerechnet, solange er offen ist), Vor/Zurück, Kürzel. */
function Peek({ state, view, search, options, onChange }: { state: PeekState; view: View; search: string; options: PeekOptions; onChange: (s: PeekState | undefined) => void }) {
  const { store, locked } = useDB();
  const outer = useContext(OuterOpenPage);
  const result = useQuery(view, search);
  const order = useMemo(() => rowOrder(result), [result]);
  const last = useRef(-1);
  const pos = peekPosition(order, state.rowID, last.current);
  if (pos.index >= 0) last.current = pos.index;
  const go = (id: string | undefined) => (id ? () => onChange({ rowID: id, viewID: state.viewID }) : undefined);
  const onPrev = go(pos.prev), onNext = go(pos.next);
  const nav = useRef({ onPrev, onNext });
  nav.current = { onPrev, onNext };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dir = peekShortcut(e);
      // In einem offenen Feld einer Zelle erweitert die Taste die Markierung; weiterblättern nähme das Getippte mit.
      if (!dir || (e.target as Element | null)?.closest?.(".dbui-popover")) return;
      e.preventDefault();
      e.stopPropagation();
      (dir === "prev" ? nav.current.onPrev : nav.current.onNext)?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const mode = openModeOf(view);
  return <>{options.render({
    store, rowID: state.rowID, row: store.blocks.get(state.rowID), mode: mode === "fullPage" ? "sidePeek" : mode, index: pos.index, total: pos.total,
    onPrev, onNext, onClose: () => onChange(undefined), locked,
    onOpenFull: outer ? () => { keepDraft(store, state.rowID); onChange(undefined); outer(state.rowID); } : undefined,
  })}</>;
}

/** Zellen, die die KI in dieser Sitzung schon zu füllen versucht hat (über alle Ansichten derselben Datenbank). */
const autoFillTried = new Set<string>();
const autoFillFailed = new Map<string, number>();
const AUTOFILL_RETRIES = 2, AUTOFILL_PAUSE = 15_000;

/** KI-Spalten füllen neue Zeilen selbst (14.12.2026): solange die Datenbank offen ist, alle 1,5 s nachsehen. */
function AutoFill() {
  const { store, db, version, locked } = useDB();
  const { ai } = useContext(ShellSlots);
  const on = !locked && !!ai?.available() && autoFillProperties(db).length > 0;
  const [tick, setTick] = useState(0);
  const abort = useRef<AbortController | null>(null);
  // Was gerade gefragt ist. Beim Weggehen wird es gleich frei, auch wenn das Modell nie antwortet.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!on) return;
    abort.current = new AbortController();
    const t = setInterval(() => setTick((n) => n + 1), 1500);
    return () => { clearInterval(t); abort.current?.abort(); abort.current = null; for (const key of asked.current) autoFillTried.delete(key); asked.current.clear(); };
  }, [on]);
  useEffect(() => {
    const signal = abort.current?.signal;
    if (!on || !ai || !signal) return;
    for (const { rowID, p } of autoFillCandidates(store, db, store.now(), autoFillTried).slice(0, 3)) {
      const key = `${rowID}:${p.id}`;
      autoFillTried.add(key);
      asked.current.add(key);
      // Weggegangen, bevor die Antwort kam: beim nächsten Öffnen neu. Ein Fehler (Netz) bekommt nach einer Pause noch zwei Versuche.
      void autoFillCell(store, p, rowID, ai, signal).then((done) => {
        if (signal.aborted) return;
        asked.current.delete(key);
        // Die Zeile wurde währenddessen geändert: für den neuen Text noch einmal.
        if (done === "changed") autoFillTried.delete(key);
      }, () => {
        if (signal.aborted) return;
        asked.current.delete(key);
        const n = (autoFillFailed.get(key) ?? 0) + 1;
        autoFillFailed.set(key, n);
        if (n <= AUTOFILL_RETRIES) setTimeout(() => autoFillTried.delete(key), AUTOFILL_PAUSE);
      });
    }
  }, [on, ai, store, db, version, tick]);
  return null;
}

/** `onOpenPage` der Shell (im Kontext steckt die Variante, die Zeilen als Peek öffnet). */
const OuterOpenPage = createContext<((rowID: string) => void) | undefined>(undefined);

// A synchronized edit can intentionally put Assignee back in the sixth
// position. Only the unmodified factory view can override a remote order.
export function taskLayoutSource(view: Pick<View, "updatedAt" | "name" | "stamp">, created: number, node: string) {
  if (view.updatedAt === created && view.name === "All tasks") return "factory";
  return view.stamp?.node === node ? "local" : "remote";
}

function Inner({ startView, historyEntry, createRowRef, blockID, viewID, onViewChange, showTitle, peek: peekOptions, inline, noun, phone, narrowList, tools = true }: { startView?: string | undefined; phone?: boolean | undefined; narrowList?: boolean | undefined; tools?: boolean | undefined; historyEntry?: object | undefined; createRowRef?: DatabaseViewProps["createRowRef"]; noun?: readonly [string, string] | undefined; blockID: string; viewID: string | undefined; onViewChange: ((id: string) => void) | undefined; showTitle: boolean; peek: PeekOptions | undefined; inline?: boolean | undefined }) {
  const ctx = useDB();
  const { store, db, version } = ctx;
  const views = useMemo(() => {
    const list = viewsForBlock(store, blockID);
    return list.length ? list : [...store.views.values()].filter((v) => v.databaseID === db.id && v.widgetOf === undefined);
  }, [store, blockID, db.id, version]);
  const body = useRef<HTMLDivElement>(null);
  const [back] = useState(() => !inline && historyEntry ? visits.get(historyEntry) : undefined);
  const [selected, setSelected] = useState(viewID ?? back?.view ?? startView);
  useEffect(() => { if (viewID) setSelected(viewID); }, [viewID]);
  const selectedView = views.find((v) => v.id === selected) ?? views[0];
  // Remember the desktop layout across renames and filters without rewriting the shared view
  // on load. The first explicit column change saves the real order and retires the preference.
  const taskKey = noun?.[0] === "task" && db.id === WORKSPACE_TASKS_DATABASE_ID && selectedView?.type === "table"
    && !globalThis.matchMedia?.("(hover: none)")?.matches ? `based.taskLayout.${selectedView.id}.${selectedView.createdAt}` : undefined;
  // Undo restores the stored properties (assignee last). Remember where the
  // displayed factory layout ended so undoing the first move also restores it.
  const layoutStep = useRef<{ key: string; before: number | undefined } | undefined>(undefined);
  const source = taskKey && selectedView ? taskLayoutSource(selectedView, db.updatedAt, store.clock.node) : undefined;
  const taskTable = useMemo(() => {
    if (!taskKey || !selectedView || source === "remote") return false;
    if (source === "factory") return true;
    if (layoutStep.current?.key === taskKey && layoutStep.current.before === store.lastUndoStep) return true;
    try { return localStorage.getItem(taskKey) === "assignee"; } catch { return false; }
  }, [taskKey, selectedView, source, store]);
  // Only adapt the original six columns. Both the view settings and the grid must see the same order.
  const active = useMemo(() => {
    const columns = selectedView?.properties;
    const group = selectedView && noun?.[0] === "task" && !phone ? taskListGroup(selectedView, db) : undefined;
    const base = selectedView && group ? { ...selectedView, groupBy: group } : selectedView;
    if (!taskTable || !columns) return base;
    const defaults = ["title", "status", "select", "date", "select", "person"];
    if (columns.filter(c => c.visible).length !== defaults.length ||
      !defaults.every((type, i) => columns[i]?.visible && columns[i]?.id === db.properties[i]?.id && db.properties[i]?.type === type)) return base;
    const properties = columns.slice();
    properties.splice(2, 0, ...properties.splice(5, 1));
    return { ...base!, properties };
  }, [selectedView, taskTable, db, noun, phone]);
  // Nur die Spalten, nicht die Gruppen: die Reihenfolge merkt sich das Gerät (unten), die Gruppen stehen in der Regel.
  const reordered = active?.properties !== selectedView?.properties;
  useLayoutEffect(() => {
    if (!taskKey || (!taskTable && source !== "remote")) return;
    if (source === "remote") layoutStep.current = undefined;
    if (reordered) layoutStep.current = { key: taskKey, before: store.lastUndoStep };
    try {
      if (reordered) localStorage.setItem(taskKey, "assignee");
      else localStorage.removeItem(taskKey);
    } catch { /* Without storage, keep the saved workspace order on the next view change. */ }
  }, [reordered, taskKey, taskTable, source, store, version]);
  const returning = back && active?.id === back.view ? back : undefined;
  const [search, setSearch] = useState(returning?.search ?? "");
  // Nur in der App: der Wert, der Pin oder das Widget, das offen ist, und ob gerade das Web die Ansicht einrichtet.
  const [place, setPlace] = useState<SystemPlace>(returning?.place ?? {});
  const placeNow = useRef(place);
  placeNow.current = place;
  const [setup, setSetup] = useState<string>();
  const save = useRef<TableHistory["save"]["current"]>(null);
  const [restore, setRestore] = useState(returning?.position);
  useLayoutEffect(() => {
    if (!back || !historyEntry) return;
    setRestore(undefined);
    onViewChange?.(back.view);
    if (back.position) return;
    const frame = requestAnimationFrame(() => {
      scrollers(body.current).forEach((el, i) => {
        const offset = back.scrolls[i];
        if (offset) el.scrollTo(offset);
      });
      requestAnimationFrame(() => {
        const row = body.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(back.row)}"], [data-undated-id="${CSS.escape(back.row)}"]`);
        (row?.querySelector<HTMLElement>(".dbui-card-open, .dbui-list-title") ?? row)?.focus({ preventScroll: true });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [back, historyEntry, onViewChange]);
  const history = useMemo(() => ({ save, restore }), [restore]);
  const clearSearch = useCallback(() => {
    setSearch("");
    // Der Knopf verschwindet mit der leeren Liste: weiter im Suchfeld, nicht ohne Fokus.
    head.current?.querySelector<HTMLElement>(".dbui-search")?.focus();
  }, []);
  const [editView, setEditView] = useState<Anchor | null>(null);
  const clearEditView = useCallback(() => setEditView(null), []);
  const [requestEdit, setRequestEdit] = useState<{ rowID: string } | undefined>(undefined);
  // Der Auftrag „Namen der neuen Zeile bearbeiten“ gilt nur bis zum Wechsel der Ansicht: sonst öffnete die Tabelle bei der
  // Rückkehr das Feld noch einmal, und die nächsten Tasten landeten im Namen.
  const select = useCallback((id: string) => { setRequestEdit(undefined); setPlace({}); setSetup(undefined); setSelected(id); onViewChange?.(id); }, [onViewChange]);
  const outerOpen = ctx.onOpenPage;

  // Peek: Zustand hier, damit er Ansichtswechsel überlebt; gespeichert über `peek.storage` (Neuladen).
  const [peek, setPeekState] = useState<PeekState | undefined>(undefined);
  const storage = peekOptions?.storage;
  const setPeek = useCallback((s: PeekState | undefined) => { setPeekState(s); storage?.set(serializePeek(s)); }, [storage]);
  // Eine neue Aufgabe, die im Peek unberührt blieb, geht mit ihm (logic/draftRow.ts).
  const peekRow = peek?.rowID;
  useEffect(() => {
    if (!peekRow) return;
    // Auch wenn der Tab geht. Steht in einem offenen Feld schon etwas, das noch nicht in der Zeile ist, bleibt sie.
    const leaving = (e: PageTransitionEvent) => {
      const el = document.activeElement as HTMLInputElement | null;
      if (!e.persisted && !(el?.value ?? (el?.isContentEditable ? el.textContent : ""))?.trim()) dropDraft(store, peekRow);
    };
    window.addEventListener("pagehide", leaving, true);
    return () => { window.removeEventListener("pagehide", leaving, true); dropDraft(store, peekRow); };
  }, [peekRow, store]);
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !peekOptions || !active) return;
    restored.current = true;
    const s = restorePeek(parsePeek(storage?.get()), {
      rowIDs: (id) => { const b = store.blocks.get(id); return !!b && b.parent === "d:" + db.id && b.trashedAt === undefined; },
      viewIDs: views.map((v) => v.id), activeViewID: active.id,
    });
    if (s) setPeekState(s);
    else storage?.set(null);
  }, [peekOptions, storage, active, views, store, db.id]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const leaveForRow = useCallback((rowID: string) => {
    keepDraft(store, rowID);
    const view = activeRef.current;
    if (historyEntry && view && outerOpen && !peekOptions?.bypass?.()) {
      const position = save.current?.(rowID);
      visits.set(historyEntry, {
        view: view.id, position, search, row: rowID, place: placeNow.current,
        scrolls: position ? [] : scrollers(body.current).map(el => ({ left: el.scrollLeft, top: el.scrollTop })),
      });
    }
    outerOpen?.(rowID);
  }, [store, historyEntry, outerOpen, search, peekOptions]);
  const openRow = useCallback((rowID: string) => {
    const view = activeRef.current;
    const row = store.blocks.get(rowID);
    const mode = openModeOf(view);
    if (peekOptions?.bypass?.()) { keepDraft(store, rowID); outerOpen?.(rowID); return; }
    if (!peekOptions || !view || !row || row.parent !== "d:" + db.id || mode === "fullPage") { leaveForRow(rowID); return; }
    setPeek({ rowID, viewID: view.id });
  }, [peekOptions, store, db.id, outerOpen, leaveForRow, setPeek]);
  const inner = useMemo(() => (peekOptions || outerOpen ? { ...ctx, onOpenPage: openRow } : ctx), [ctx, peekOptions, outerOpen, openRow]);
  const onOpenPage = inner.onOpenPage;
  // Handy: Tabelle als Liste, außer man hat sie dort ausdrücklich als Tabelle gewählt.
  const { renderSystemList } = useContext(ShellSlots);
  const [entry, setEntry] = useState(0);
  const head = useRef<HTMLDivElement>(null);
  const [asTable, setAsTable] = useState<{ id: string; on: boolean }>();
  const table = !!active && (asTable?.id === active.id ? asTable.on : phoneTable.get(active.id));
  // Unter dieser Breite stünde mehr als die Hälfte der Spalten außerhalb: dann rollt nur noch die Liste, und nur nach unten.
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = body.current;
    if (!narrowList || phone || !el) return;
    const measure = () => setNarrow(el.clientWidth > 0 && el.clientWidth < NARROW_BOARD);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [narrowList, phone, !active]);
  const shown = useMemo(() => ((phone && active?.type === "table" && !table) || (narrow && active?.type === "board") ? { ...active, type: "list" } : active), [phone, active, table, narrow]);
  if (!active || !shown) return <div className="dbui-empty">This database has no views.</div>;
  const titled = showTitle && !(inline && active.showTitle === false);
  const peekView = peek ? views.find((v) => v.id === peek.viewID) ?? active : undefined;
  const showTable = (on: boolean) => { phoneTable.set(active.id, on); setAsTable({ id: active.id, on }); };
  const timed = (shown.type === "calendar" || shown.type === "timeline") && !!calendarDateProperty(db, shown);
  const system = !!phone && !inline && (["list", "gallery", "board", "table"].includes(shown.type) || timed || systemDraws(shown.type) && setup !== active.id) && !!renderSystemList;
  const press = (selector: string) => () => head.current?.querySelector<HTMLElement>(selector)?.click();
  const onNew = (template?: string) => {
    // Die Hülle hat ihr eigenes Feld für den Namen; eine Vorlage öffnet sich wie überall.
    // Ein Board ohne Gruppe hat keinen Platz dafür: Dort entsteht die Zeile wie im Browser und öffnet sich.
    if (system && template === undefined && (shown.type !== "board" || groupProperty(db, shown))) { setEntry((n) => n + 1); return; }
    const values = newRowValues(db, scoped(active, ctx.scope), groupProperty(db, active), null);
    // BSD-8: in Kalender und Timeline bekommt die neue Zeile heute als Datum (sonst landet sie unter „No date“).
    const dateProp = active.type === "calendar" || active.type === "timeline" ? calendarDateProperty(db, active) : undefined;
    const endProp = calendarEndProperty(db, active);
    const id = dateProp?.type === "date" && (!endProp || endProp.type === "date")
      ? addRowOnDay(store, db.id, { dateID: dateProp.id, ...(endProp && endProp.id !== dateProp.id ? { endID: endProp.id } : {}) }, today(), { values, ...(template !== undefined ? { template } : {}) })
      : addRow(store, db.id, { values, ...(template !== undefined ? { template } : {}) });
    if (!id) return;
    noteDraft(store, db, id);
    ctx.engine.keep(scoped(active, ctx.scope), id);
    if (shown.type === "table" && !template && (!search || !onOpenPage)) setRequestEdit({ rowID: id });
    else onOpenPage?.(id);
  };
  return (
    <DBContext.Provider value={inner}>
      {/* Inline lässt sich der Titel je Ansicht ausblenden (wie Notions „Show database title“); dann nur noch die Liste. */}
      {tools || views.length > 1 ? <div ref={head} className={"dbui-head" + (titled ? "" : " untitled") + (tools ? "" : " plain")}>
        {titled && <Title />}
        <BasedToolbar label="Database tools" className="dbui-toolbar">
          <Tabs views={views} active={active} onSelect={select} blockID={blockID} inline={inline} listed={narrow} onEdit={setEditView} pill={phone ? { shown: shown.type, onTable: showTable } : undefined} />
          {tools ? <Toolbar createRowRef={createRowRef} view={active} search={search} setSearch={setSearch} onNew={onNew} settingsRequest={editView} onSettingsShown={clearEditView} onSelect={select} canDelete={views.length > 1} noun={noun} /> : null}
          {tools && inline && outerOpen ? (
            <button type="button" className="dbui-icon-btn dbui-open-full" aria-label="Open as full page" title="Open as full page" onClick={() => outerOpen(blockID)}>
              <Icon name="open" size={14} />
            </button>
          ) : null}
        </BasedToolbar>
      </div> : null}
      <div ref={body} className="dbui-body" role="tabpanel" aria-label={active.name} data-view-type={shown.type} data-phone-rows={phone ? "" : undefined}>
        {setup === active.id && !system && <span data-native-back=""><BasedButton label="Done" variant="primary" onClick={() => setSetup(undefined)} /></span>}
        <TableHistoryContext.Provider value={!inline && shown.type === "table" ? history : null}>
          <RowNoun.Provider value={noun}><ClearSearch.Provider value={search ? clearSearch : undefined}><PhoneRows.Provider value={!!phone}><OwnFilters.Provider value={tools}>{system ? <SystemView key={active.id} view={shown} search={search} onSearch={setSearch} entry={entry} onView={select} place={place} onPlace={setPlace}
            views={views.map((v) => ({ id: v.id, name: phoneViewName(v, active, shown.type), type: v.id === active.id ? shown.type : v.type, on: v.id === active.id }))}
            tools={[
              // Fragen und Widgets legt man im Web an und ordnet sie dort; „Done“ führt zurück.
              ...((active.type === "form" || active.type === "dashboard") && !ctx.locked ? [{ id: "edit", label: active.type === "form" ? "Edit form" : "Edit dashboard", icon: "edit", on: false, run: () => setSetup(active.id) }] : []),
              ...(ctx.readOnly || active.type === "form" || active.type === "dashboard" ? [] : [
              { id: "filter", label: "Filter", icon: "filter", on: countConditions(active.filter) > 0, run: press("[data-db-command=KeyF]") },
              { id: "sort", label: "Sort", icon: "sort", on: !!active.sorts?.length, run: press("[data-db-command=KeyS]") },
              ...(systemDraws(active.type) ? [] : [{ id: "group", label: "Group", icon: "group", on: !!active.groupBy, run: press("[data-db-command=KeyG]") }]),
              ]),
              ...(ctx.readOnly ? [] : [{ id: "settings", label: "View settings", icon: "settings", on: false, run: press("[aria-label='View settings']") }]),
              ...(active.type === "table" ? [{ id: "table", label: shown.type === "table" ? "Show as list" : "Show as table", icon: shown.type === "table" ? "list" : "table", on: false, run: () => showTable(shown.type !== "table") }] : []),
            ]} /> : <ViewBody key={active.id + shown.type} view={shown} search={search} requestEdit={requestEdit} />}</OwnFilters.Provider></PhoneRows.Provider></ClearSearch.Provider></RowNoun.Provider>
        </TableHistoryContext.Provider>
      </div>
      <AutoFill />
      {peek && peekView && peekOptions && (
        <OuterOpenPage.Provider value={outerOpen ? leaveForRow : undefined}>
          <Peek state={peek} view={peekView} search={peekView.id === active.id ? search : ""} options={peekOptions} onChange={setPeek} />
        </OuterOpenPage.Provider>
      )}
    </DBContext.Provider>
  );
}

/**
 * Eine Datenbank mit Ansichten. Alle Änderungen laufen über Store-Transaktionen; neu gerechnet wird nur,
 * wenn sich diese Datenbank oder eine über Relationen gelesene ändert.
 */
export function DatabaseView(props: DatabaseViewProps) {
  const { store, databaseID } = props;
  const ctx = useDatabaseContext(store, databaseID, { readOnly: props.readOnly, onOpenPage: props.onOpenPage, isAgentEdit: props.isAgentEdit, weekStart: props.weekStart, rowActions: props.rowActions, scope: props.scope, excludeRows: props.excludeRows });
  const style = { height: props.height ?? (props.inline ? "auto" : "100%") };
  const inline = useMemo(() => (props.inline ? { pageSize: INLINE_PAGE_SIZE } : null), [props.inline]);
  const slots = useMemo(() => ({ renderForm: props.renderForm, renderSystemList: props.renderSystemList, files: props.files, ai: props.ai, databases: props.databases, people: props.people, assignees: props.assignees, relations: props.relations, mentions: props.mentions, cellDrafts: props.cellDrafts }), [props.renderForm, props.renderSystemList, props.files, props.ai, props.databases, props.people, props.assignees, props.relations, props.mentions, props.cellDrafts]);
  // BSD-293: ⌘Z/⇧⌘Z (⌘Y) für Änderungen in der Datenbank, solange der Fokus nicht in einem Textfeld oder Editor liegt.
  // Mehrere Datenbanken im Fenster (geteilte Ansicht: jede mit eigenem Store): genau eine nimmt die Taste (logic/undoOwner.ts).
  const root = useRef<HTMLDivElement>(null);
  const found = !!ctx;
  useEffect(() => {
    const el = root.current;
    if (props.readOnly || !el) return;
    const leave = joinUndo(el);
    const onKey = (e: KeyboardEvent) => {
      const k = undoKey(e);
      if (!k || e.defaultPrevented || isEditable(e.target) || undoOwner(e.target) !== root.current) return;
      e.preventDefault();
      if (k === "undo") store.undo();
      else store.redo();
    };
    window.addEventListener("keydown", onKey);
    return () => { leave(); window.removeEventListener("keydown", onKey); };
  }, [store, props.readOnly, found]);
  const controlFocus = useControlFocus();
  const attach = useCallback((el: HTMLDivElement) => {
    root.current = el;
    const stop = controlFocus(el);
    return () => { stop(); root.current = null; };
  }, [controlFocus]);
  if (!ctx) return <div className="dbui-root dbui-empty" style={style} role="status">Database not found.</div>;
  return (
    <DBContext.Provider value={ctx}>
      <ShellSlots.Provider value={slots}>
      <InlineView.Provider value={inline}>
      <TypeToEdit.Provider value={props.typeToEdit !== false}>
      <div ref={attach} className={"dbui-root" + (props.inline ? " inline" : "") + (props.className ? " " + props.className : "")} style={style} data-testid="database-view"
        onKeyDownCapture={(e) => {
          if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || e.defaultPrevented || isEditable(e.target)) return;
          const target = e.target as HTMLElement;
          if (target.closest(".dbui-root") !== e.currentTarget || target.closest("[role=dialog],[role=menu]")) return;
          const tool = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(".dbui-toolbar [data-db-command]")).find(t => t.dataset.dbCommand === e.code);
          if (!tool || !tool.getClientRects().length) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.code === "KeyV" || tool.tagName === "INPUT") tool.focus();
          else (tool.querySelector("button") ?? tool).click();
        }}>
        <Inner startView={props.startView} historyEntry={props.historyEntry} createRowRef={props.createRowRef} blockID={props.blockID ?? ctx.db.blockID} viewID={props.viewID} onViewChange={props.onViewChange} showTitle={props.showTitle !== false} peek={props.peek} inline={props.inline} noun={props.noun} phone={props.phone} narrowList={props.narrowList} tools={props.tools} />
      </div>
      </TypeToEdit.Provider>
      </InlineView.Provider>
      </ShellSlots.Provider>
    </DBContext.Provider>
  );
}

/** ⌘Z → undo, ⇧⌘Z oder ⌘Y → redo (Strg statt ⌘ außerhalb von Apple). */
export function undoKey(e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): "undo" | "redo" | undefined {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return undefined;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && !e.shiftKey) return "redo";
  return undefined;
}

/** Textfelder und Editoren behalten ihr eigenes Undo. */
function isEditable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && typeof el.closest === "function" && !!el.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']");
}
