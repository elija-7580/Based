// Library: alles im Workspace auf einen Blick – Seiten, Datenbanken, Zeilen – mit Suche, Filtern (Art, Ort, Favoriten,
// gleicher Titel), Sortierung und Mehrfachauswahl für Verschieben, Duplizieren, Favorisieren und Papierkorb.
// Vorlage: Swift legacy/App/Shared/Views/Library/LibraryView.swift. Die Einträge kommen aus dem Store-Worker
// (`client.library()`), gefiltert und sortiert wird hier mit `filterLibrary` aus @based/core; die Liste ist
// virtualisiert (nur sichtbare Zeilen im DOM). In der iPhone-App zeichnet SwiftUI die Liste (mobile/NativeLibrary.tsx).
import { EmptyDesk } from "./Desk.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { emptyHints, libraryHints } from "../shell/listHints.js";
import { useVirtualRowKeys } from "../shell/virtualRowKeys.js";
import { guarded } from "../shell/ViewBoundary.js";
import { LibraryTypeBadge } from "../components/LibraryTypeBadge.js";
import { LibraryTypes } from "./LibraryTypes.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useListPreference } from "../shell/batchSelection.js";
import { useAreaSidebarShown } from "../shell/areaSidebar.js";
import { LibraryTabs, type LibraryPlace } from "../components/LibraryTabs.js";
import { IconView } from "@based/editor";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { DropdownMenu, type DropdownMenuOption } from "@astryxdesign/core/DropdownMenu";
import { IconButton } from "@astryxdesign/core/IconButton";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import { LIBRARY_PRESETS, duplicateTitleKeys, filterLibrary, type LibraryItem, type LibraryType, type LibraryKind, type LibraryQuery, type LibrarySort } from "@based/core";
import { VirtualList } from "@based/ui";
import { BasedConfirm, BasedEmpty, BasedIconButton, BasedToolbar, BasedField, SystemMenuButton } from "@based/ui/astryx";
import { systemUI, type MenuEntry } from "@based/ui/native";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { MoveDialog } from "../components/MoveDialog.js";
import { LoadFailure } from "../shell/useSnapshot.js";
import { Icon, type IconName } from "../icons.js";
import { keepItems, lastItems } from "./libraryItems.js";
import { lastStep, subscribeSteps, trashedOf } from "../shell/pageUndo.js";
import { fromSwift, relative } from "../shell/format.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { NativeLibrary } from "../mobile/NativeLibrary.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import "./library.css";
import { objectAttr } from "../shell/objects.js";
import { PHONE_LAYOUT_QUERY, useIsPhone } from "../phone/usePhoneLayout.js";

const KIND_LABEL: Record<LibraryKind, string> = { page: "Page", database: "Database", row: "Row" };
const KIND_ICON: Record<LibraryKind, IconName> = { page: "page", database: "database", row: "page" };
const TYPE_FILTERS: { id: string; label: string; kinds: LibraryKind[] }[] = [
  { id: "all", label: "All types", kinds: [] },
  { id: "pages", label: "Pages", kinds: ["page"] },
  { id: "databases", label: "Databases", kinds: ["database"] },
  { id: "rows", label: "Rows", kinds: ["row"] },
  { id: "containers", label: "Pages and databases", kinds: ["page", "database"] },
];
/** Polish 12.12.2026: ohne Filter ruhig – Datenbankzeilen („Untitled · Row“) fluteten die Liste. Zeilen über „Rows“/„All types“. */
const DEFAULT_TYPE = "containers";
const SORTS: { id: LibrarySort; label: string }[] = [
  { id: "edited", label: "Last edited" },
  { id: "created", label: "Created" },
  { id: "title", label: "Title" },
];
/** Richtung, mit der eine Sortierung anfängt: Daten neueste zuerst, Titel A→Z. */
const defaultAscending = (s: LibrarySort) => s === "title";

/** Am Handy ist jede Zeile ein Ziel für den Daumen (44 px); sonst die Bedienhöhe. */
const PHONE_ROW = 44;
function rowHeight(): number {
  if (typeof document === "undefined") return 32;
  if (typeof matchMedia === "function" && matchMedia(PHONE_LAYOUT_QUERY).matches) return PHONE_ROW;
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--control-md"));
  return Number.isFinite(v) && v > 0 ? v : 32;
}

const check = <Icon name="check" size={16} />;
const none = <span className="lib-nocheck" aria-hidden="true" />;

/** Auswahl in der Werkzeugleiste. In der iPhone-App öffnet iOS das Menü, und in der Kapsel steht nur der Wert. */
function FilterMenu({ label, value, items }: { label: string; value: string; items: DropdownMenuOption[] }) {
  const name = `${label}: ${value}`;
  if (!systemUI()) return <DropdownMenu button={{ label: name, variant: "secondary", children: value }} items={items} menuWidth={240} alignment="start" />;
  const entries = () => items.map((i): MenuEntry => "onClick" in i && typeof i.label === "string"
    ? { label: i.label, checked: i.icon === check, run: i.onClick as () => void } : { separator: true });
  return <SystemMenuButton label={name} variant="secondary" entries={entries}>{value}</SystemMenuButton>;
}

/** Ein gemerkter Schalter (shell/batchSelection.tsx merkt sich Text). */
function useFlag(key: string): [boolean, (on: boolean) => void] {
  const [value, set] = useListPreference(key);
  return [value === "on", (on) => set(on ? "on" : "")];
}

interface Props {
  client: StoreClient;
  state: ShellState;
  onOpenPage: (id: string) => void;
  /** BSD-281: Reiter Pages/Graph. */
  /** Legt eine Seite in „Private“ an und öffnet sie (Kopfzeile, Taste N). */
  onNewPage?: () => void;
  onSwitch?: (to: "drive" | LibraryPlace) => void;
}

/** Alle Sammelaktionen teilen sich einen Platz: Zwei zugleich gälten derselben Auswahl. */
const BULK = "bulk";

export const Library = guarded("Library", LibraryContent);
function LibraryContent({ client, state, onOpenPage, onSwitch, onNewPage }: Props) {
  const sideShown = useAreaSidebarShown();
  const isPhone = useIsPhone();
  const [items, setItems] = useState<LibraryItem[] | undefined>(() => lastItems(client));
  /** Die Liste kommt aus dem laufenden Besuch, nicht vom letzten (für Tests und Messungen). */
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<string | undefined>();
  // Suche, Filter und Sortierung bleiben stehen, wenn man etwas öffnet und zurückkommt (dieser Tab, diese Sitzung).
  const [text, setText] = useListPreference("library.search");
  const [type, setType] = useListPreference("library.type", DEFAULT_TYPE);
  const [managing, setManaging] = useState(false);
  const [revision, setRevision] = useState(0);
  const [section, setPlace] = useListPreference("library.place");
  const setSection = (id: string | undefined) => setPlace(id ?? "");
  const [favoritesOnly, setFavoritesOnly] = useFlag("library.favorites");
  const [sameTitle, setSameTitle] = useFlag("library.sameTitle");
  const [keptSort, setSort] = useListPreference("library.sort", "edited");
  const sort: LibrarySort = SORTS.find((s) => s.id === keptSort)?.id ?? "edited";
  const [ascending, setAscending] = useFlag("library.ascending");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const anchor = useRef<string | undefined>(undefined);
  const height = useMemo(rowHeight, []);
  const readOnly = state.status.state === "readonly";

  // Einträge laden und bei Änderungen der Struktur oder der Titel nachladen (kurz gesammelt).
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      client.library(true).then((list) => alive && (setItems(keepItems(client, list)), setLoaded(true), setFailed(undefined)), (e: Error) => alive && setFailed(e.message));
    }, loaded ? 120 : 0);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [client, state.outline, state.titles, revision]);

  const sections = state.outline?.sections ?? [];
  // Der gewählte Teamspace kann inzwischen gelöscht sein
  const activeSection = section !== "" && sections.some((s) => s.id === section) ? section : undefined;
  const query: LibraryQuery = useMemo(() => {
    const q: LibraryQuery = { text, kinds: TYPE_FILTERS.find((t) => t.id === type)?.kinds ?? [], favoritesOnly, sort, ascending };
    if (activeSection !== undefined) q.section = activeSection;
    return q;
  }, [text, type, activeSection, favoritesOnly, sort, ascending]);
  const sources = useMemo(() => (items ?? []).filter(i => i.source).sort((a, b) =>
    Number(!!b.libraryType) - Number(!!a.libraryType) || a.title.localeCompare(b.title)), [items]);
  const types = useMemo(() => {
    const byName = new Map<string, LibraryType>();
    for (const i of items ?? []) if (i.libraryType) byName.set(i.libraryType.name, i.libraryType);
    const order = new Map<string, number>(Object.values(LIBRARY_PRESETS).map((t, i) => [t.name, i]));
    return [...byName.values()].sort((a, b) => (order.get(a.name) ?? order.size) - (order.get(b.name) ?? order.size) || a.name.localeCompare(b.name));
  }, [items]);
  const custom = types.find(t => type === "type:" + t.name);
  const scope = useMemo(() => {
    const visible = custom ? items?.filter(item => item.libraryType?.name === custom.name) : items;
    return filterLibrary(visible ?? [], query);
  }, [items, query, custom]);
  // Gleiche Titel gelten für das, was Art, Ort, Favoriten und Suche übrig lassen: sonst versprach „More“ 68, die Liste
  // zeigte 12, und zu mancher Seite fehlte das Gegenstück, weil es eine ausgeblendete Zeile war.
  const duplicates = useMemo(() => duplicateTitleKeys(scope).size, [scope]);
  const rows = useMemo(() => (sameTitle ? filterLibrary(scope, { onlyDuplicateTitles: true, sort, ascending }) : scope), [scope, sameTitle, sort, ascending]);
  const filterType = (target: LibraryType) => {
    setType("type:" + target.name);
    setManaging(false);
    setText("");
    setSection(undefined);
    setSameTitle(false);
    setFavoritesOnly(false);
    clearSelection();
  };
  useEffect(() => { if (items && type.startsWith("type:") && !custom) setType(DEFAULT_TYPE); }, [custom, type, items]);

  // Auswahl: nur, was es noch gibt
  useEffect(() => {
    if (!items || selected.size === 0) return;
    const have = new Set(items.map((i) => i.id));
    if ([...selected].some((id) => !have.has(id))) setSelected(new Set([...selected].filter((id) => have.has(id))));
  }, [items]);

  const selectedRows = useMemo(() => rows.filter((r) => selected.has(r.id)), [rows, selected]);
  const ids = useMemo(() => [...selected], [selected]);
  const allVisible = rows.length > 0 && selectedRows.length === rows.length;
  const filtered = text.trim() !== "" || type !== DEFAULT_TYPE || activeSection !== undefined || favoritesOnly || sameTitle;

  const toggle = useCallback((id: string, range: boolean) => {
    const a = anchor.current;
    setSelected((prev) => {
      const next = new Set(prev);
      if (range && a !== undefined && a !== id) {
        const i = rows.findIndex((r) => r.id === a), j = rows.findIndex((r) => r.id === id);
        if (i >= 0 && j >= 0) {
          for (let k = Math.min(i, j); k <= Math.max(i, j); k++) next.add(rows[k]!.id);
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchor.current = id;
  }, [rows]);

  /** Auch der Ausgangspunkt für Umschalt ist weg (Astra, E14-026). */
  const clearSelection = () => { anchor.current = undefined; setSelected(new Set()); };

  const clearFilters = () => {
    setType(DEFAULT_TYPE);
    setSection(undefined);
    setFavoritesOnly(false);
    setSameTitle(false);
  };

  // Läuft eine Sammelaktion, steht das sofort da (bei Tausenden Seiten dauert sie spürbar); Knöpfe sind solange aus.
  const [working, setWorking] = useState<string | undefined>();
  /** Was gerade läuft. Dasselbe geht nicht zweimal hinaus, auch nicht im selben Augenblick (Astra, 27.12.2026, E14-008). */
  const going = useRef(new Set<string>());
  const once = async (key: string, f: () => Promise<void>) => {
    if (readOnly || going.current.has(key)) return;
    going.current.add(key);
    try { await f(); } finally { going.current.delete(key); }
  };
  const run = (key: string, label: string, f: () => Promise<unknown>, progress?: string) => once(key, async () => {
    if (progress) setWorking(progress);
    try {
      await f();
      setNotice(label);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      if (progress) setWorking(undefined);
    }
  });
  const n = ids.length;
  // Audit A04: Ausgewähltes, das der Filter gerade versteckt, wird genannt – Aktionen gelten sonst unbemerkt auch dafür.
  const hidden = n - selectedRows.length;
  const things = (k: number) => `${k} ${k === 1 ? "item" : "items"}`;
  const allFavorite = n > 0 && items !== undefined && ids.every((id) => items.find((i) => i.id === id)?.favorite);
  // Kein Nachfragen (docs/quality/checklist.md: nur endgültiges Löschen fragt): der Hinweis „Moved to Trash · Undo“
  // und ⌘Z holen die Seiten zurück (components/PageUndo.tsx).
  // Ausgewähltes, das Suche oder Filter gerade verbergen, geht nie ungesehen mit (Astra, 26.12.2026).
  const [confirmHidden, setConfirmHidden] = useState(false);
  const trash = () => (hidden > 0 ? setConfirmHidden(true) : void trashNow());
  // Die Meldung zählt, was wirklich ging: Geschütztes oder ein Fehler bleibt ausgewählt, den Grund sagt der Hinweis dazu.
  const moveToTrash = (list: readonly string[], key = BULK) => once(key, async () => {
    setWorking(`Moving ${things(list.length)} to Trash…`);
    const done = await trashedOf(client, list);
    setNotice(done.length ? `Moved ${things(done.length)} to Trash.` : undefined);
    // Nur das Verschobene: Was man inzwischen neu gewählt hat, bleibt gewählt (Astra, E14-027).
    if (done.length) setSelected((prev) => new Set([...prev].filter((id) => !done.includes(id))));
    setWorking(undefined);
  });
  const trashNow = () => moveToTrash(ids);

  const typeItems: DropdownMenuOption[] = TYPE_FILTERS.map((t) => ({ id: t.id, label: t.label, icon: type === t.id ? check : none, onClick: () => setType(t.id) }));
  if (types.length) typeItems.push({ type: "divider" }, ...types.map(t => ({
    id: "type:" + t.name, label: t.name, icon: custom?.name === t.name ? check : none, onClick: () => setType("type:" + t.name),
  })));
  const locationItems: DropdownMenuOption[] = [
    { id: "any", label: "Anywhere", icon: activeSection === undefined ? check : none, onClick: () => setSection(undefined) },
    { type: "divider" },
    ...sections.map((s) => ({ id: s.id, label: s.name, icon: activeSection === s.id ? check : none, onClick: () => setSection(s.id) })),
  ];
  const sortItems: DropdownMenuOption[] = [
    ...SORTS.map((s) => ({ id: s.id, label: s.label, icon: sort === s.id ? check : none, onClick: () => { setSort(s.id); setAscending(defaultAscending(s.id)); } })),
    { type: "divider" },
    { id: "asc", label: sort === "title" ? "A to Z" : "Oldest first", icon: ascending ? check : none, onClick: () => setAscending(true) },
    { id: "desc", label: sort === "title" ? "Z to A" : "Newest first", icon: !ascending ? check : none, onClick: () => setAscending(false) },
  ];
  const typeLabel = custom?.name ?? TYPE_FILTERS.find((t) => t.id === type)?.label ?? "All types";
  const locationLabel = activeSection === undefined ? "Anywhere" : (sections.find((s) => s.id === activeSection)?.name ?? "Anywhere");
  const sortLabel = SORTS.find((s) => s.id === sort)?.label ?? "Last edited";

  const keys = useVirtualRowKeys({
    rows,
    open: i => onOpenPage(rows[i]!.id),
    select: (i, range) => toggle(rows[i]!.id, range),
    clear: clearSelection,
  });
  const now = new Date();
  const renderRow = (i: number, style: CSSProperties) => {
    const item = rows[i]!;
    const isSelected = selected.has(item.id);
    const onRowClick = (e: MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest("button, input, label, a")) return;
      if (e.shiftKey || e.metaKey || e.ctrlKey || selected.size > 0) {
        if (e.shiftKey) window.getSelection()?.removeAllRanges();
        toggle(item.id, e.shiftKey);
        return;
      }
      onOpenPage(item.id);
    };
    return (
      <div role="listitem" aria-label={item.title} className={"lib-row" + (isSelected ? " selected" : "")} style={style} data-id={item.id} data-object={objectAttr("page", item.id)} onClick={onRowClick}>
        {/* Umschalt = Bereich. Nur hier: Ein eigener Klick daneben schaltete die Zeile zweimal, sie blieb ungewählt (E14-026). */}
        <span className="lib-check">
          <CheckboxInput label={`Select ${item.title}`} isLabelHidden value={isSelected} onChange={(_, e) => toggle(item.id, (e.nativeEvent as unknown as globalThis.MouseEvent).shiftKey === true)} />
        </span>
        <span className="lib-icon" aria-hidden="true"><IconView icon={item.icon} fallback={<Icon name={KIND_ICON[item.kind]} size={16} />} /></span>
        <button {...keys.titleProps(i)} type="button" className="lib-title link-button" title={item.parentID ? `${item.title} (in ${item.location})` : item.title} onClick={() => onOpenPage(item.id)}>
          <span className="lib-title-text">{item.title}</span>
          {/* Fehlt die Spalte „Location“, sagt die Zeile selbst, woher sie kommt: „Bake bread“ steht sonst zwölfmal gleich da. */}
          {item.parentID ? <span className="lib-from t-desc" aria-hidden="true">{item.location}</span> : null}
          {item.favorite ? <span className="lib-fav" role="img" aria-label="Favorite"><Icon name="star" size={14} filled /></span> : null}
        </button>
        <span className="lib-kind t-desc" data-typed={item.libraryType ? "" : undefined}>
          {item.libraryType ? <LibraryTypeBadge type={item.libraryType} onClick={() => filterType(item.libraryType!)} /> : KIND_LABEL[item.kind]}
        </span>
        <span className="lib-location t-desc" title={item.location}>{item.location}</span>
        <span className="lib-date t-meta">{relative(fromSwift(item.edited), now)}</span>
        <span className="lib-date t-meta">{relative(fromSwift(item.created), now)}</span>
      </div>
    );
  };

  const total = filtered ? items?.length ?? 0 : rows.length;
  const system = nativeScreens();
  // Das Suchfeld von iOS fängt leer an: eine gemerkte Suche bliebe dort unsichtbar.
  useEffect(() => { if (system) setText(""); }, [system]);
  // ⌘Z nimmt den Schritt zurück, von dem die Meldung im Kopf spricht: dann stimmt sie nicht mehr.
  const noticeStep = useRef(0);
  useEffect(() => { if (notice) noticeStep.current = lastStep()?.seq ?? 0; }, [notice]);
  useEffect(() => subscribeSteps(() => { if ((lastStep()?.seq ?? 0) < noticeStep.current) setNotice(undefined); }), []);
  // In der App steht die Meldung unter dem Titel und macht der Anzahl wieder Platz.
  useEffect(() => {
    if (!system || !notice) return;
    const t = setTimeout(() => setNotice(undefined), 6000);
    return () => clearTimeout(t);
  }, [system, notice]);
  const counted = filtered ? `${rows.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} items` : `${total.toLocaleString("en-US")} ${total === 1 ? "item" : "items"}`;
  const head = (
    <AreaActions count={<p className="t-meta area-count" role="status" aria-live="polite" data-testid="library-count" data-head-count="">
        {items === undefined ? "Loading…" : counted}
        {notice ? ` · ${notice}` : ""}
      </p>}
      main={onNewPage && !readOnly ? { label: "New page", onClick: onNewPage } : undefined}
      more={[
        { label: sameTitle ? "Show all titles" : "Find same titles", description: duplicates > 0 ? `${duplicates} ${duplicates === 1 ? "title is" : "titles are"} used more than once in this list` : "No title is used more than once in this list", onSelect: () => setSameTitle(!sameTitle) },
        { label: "Manage types…", description: "Types like Task or Person, and their databases", onSelect: () => setManaging(true) },
      ]} />
  );
  const dialogs = <>
    {managing ? <LibraryTypes client={client} sources={sources} readOnly={readOnly}
      onClose={() => setManaging(false)} onOpen={onOpenPage} onFilter={filterType}
      onChange={() => setRevision(r => r + 1)} /> : null}
    <BasedConfirm open={confirmHidden && n > 0 && !readOnly} title={`Move ${things(n)} to Trash?`}
      description={`${hidden === n ? "All of them are" : `${hidden} of them ${hidden === 1 ? "is" : "are"}`} hidden by your search or filter right now. You can restore them from the Trash.`}
      actionLabel="Move to Trash" onClose={() => setConfirmHidden(false)} onConfirm={() => { setConfirmHidden(false); void trashNow(); }} />
    {moving && !readOnly && state.outline ? (
      <MoveDialog client={client} state={state} ids={ids} onClose={() => { setMoving(false); if (system) clearSelection(); }} onMoved={(t) => {
        setNotice(`Moved ${things(n)} to ${t.label}.`);
        clearSelection();
      }} />
    ) : null}
  </>;
  if (system) {
    const options = (list: DropdownMenuOption[]) => list.flatMap((o) => ("onClick" in o && typeof o.label === "string" && o.id ? [{ id: o.id, label: o.label, run: o.onClick as () => void }] : []));
    const pick = (value: string, list: DropdownMenuOption[]) => { const all = options(list); return { value, options: all.map(({ id, label }) => ({ id, label })), pick: (id: string) => all.find((o) => o.id === id)?.run() }; };
    return (
      <div className="lib" data-testid="library" data-count={rows.length} data-loaded={loaded ? "" : undefined}>
        {head}
        <NativeLibrary items={rows} loading={items === undefined && !failed} failed={failed} detail={notice ?? counted} filtered={filtered && total > 0} searching={text !== ""} readOnly={readOnly}
          type={pick(type, typeItems)} place={pick(activeSection ?? "any", locationItems)} sort={pick(sort, sortItems.slice(0, SORTS.length))} order={pick(ascending ? "asc" : "desc", sortItems.slice(SORTS.length))}
          favorites={{ on: favoritesOnly, toggle: () => setFavoritesOnly(!favoritesOnly) }} onArea={onSwitch}
          onSearch={setText} onOpen={onOpenPage} onClear={() => { setText(""); clearFilters(); }} onRefresh={() => client.syncNow()}
          onFavorite={(i) => void run("favorite " + i.id, i.favorite ? "Removed from Favorites." : "Added to Favorites.", () => client.command({ op: "favorite", ids: [i.id], on: !i.favorite }))}
          onDuplicate={(id) => void run("duplicate " + id, "Duplicated 1 item.", () => client.command({ op: "duplicate", ids: [id] }))}
          onMove={(id) => { setSelected(new Set([id])); setMoving(true); }}
          onTrash={(id) => void moveToTrash([id], "trash " + id)} />
        {dialogs}
      </div>
    );
  }
  const tabs = onSwitch && !sideShown ? <LibraryTabs key="tabs" value="library" onNavigate={onSwitch} /> : null;
  // Neben der Werkzeugleiste, nicht darin: dort wäre das Feld mit Tab nicht erreichbar (nur mit Pfeiltasten).
  const search = <span key="search" className={isPhone ? "lib-search" : "based-tools-search lib-search"}><BasedField type="search" label="Search the library" labelHidden placeholder="Search the library" value={text} onChange={setText} /></span>;
  // Mit Schlüssel: Beim Wechsel zwischen einer und zwei Zeilen (Fenster schmaler oder breiter) bleibt dasselbe Feld stehen. Neu
  // gebaut verlöre es mitten im Suchen den Fokus.
  // Mit Umschalter zwei Zeilen: Umschalter und Suche, darunter alle Filter. Am Telefon bleibt er in der Reihe der Filter.
  const twoLines = !!tabs && !isPhone;
  const filters = (
    <Toolbar key="filters"
      label="Library filters"
      className="lib-toolbar"
      startContent={
        <>
          {twoLines ? null : tabs}
          <FilterMenu label="Type" value={typeLabel} items={typeItems} />
          <FilterMenu label="In" value={locationLabel} items={locationItems} />
          <BasedIconButton label="Favorites" icon={<Icon name="star" size={16} filled={favoritesOnly} />} pressed={favoritesOnly} onClick={() => setFavoritesOnly(!favoritesOnly)} />
          <FilterMenu label="Sort" value={sortLabel} items={sortItems} />
          {sameTitle ? <ToggleButton label="Same title" icon={<Icon name="duplicate" size={16} />} isPressed onPressedChange={() => setSameTitle(false)} /> : null}
        </>
      }
    />
  );
  return (
    <div className="lib" ref={keys.root} data-testid="library" data-count={rows.length} data-loaded={loaded ? "" : undefined}>
      {head}

      <BasedToolbar label="Library tools" className={twoLines ? "based-tools lib-switch lib-with-tabs" : "based-tools lib-switch"}>
      {twoLines ? [tabs, search, filters] : [filters, search]}
      </BasedToolbar>

      {n > 0 ? (
        <Toolbar
          label="Selection"
         
          className="lib-bulk"
          startContent={
            <>
              <IconButton label="Clear selection" variant="ghost" icon={<Icon name="close" size={16} />} onClick={clearSelection} />
              <strong data-testid="library-selected">{working ?? (hidden > 0 ? `${n} selected · ${hidden} hidden by filter` : `${n} selected`)}</strong>
              {hidden > 0 && !working ? <Button label="Only visible" variant="ghost" onClick={() => setSelected(new Set(selectedRows.map((r) => r.id)))} /> : null}
            </>
          }
          endContent={readOnly ? undefined :
            <>
              <Button label="Move to…" variant="ghost" icon={<Icon name="move" size={16} />} isDisabled={working !== undefined} onClick={() => setMoving(true)} />
              <Button label="Duplicate" variant="ghost" icon={<Icon name="duplicate" size={16} />} isDisabled={working !== undefined} onClick={() => void run(BULK, `Duplicated ${things(n)}.`, () => client.command({ op: "duplicate", ids }), `Duplicating ${things(n)}…`)} />
              <Button label={allFavorite ? "Remove from Favorites" : "Add to Favorites"} variant="ghost" icon={<Icon name="star" size={16} />} isDisabled={working !== undefined} onClick={() => void run(BULK, allFavorite ? `Removed ${things(n)} from Favorites.` : `Added ${things(n)} to Favorites.`, () => client.command({ op: "favorite", ids, on: !allFavorite }))} />
              <Button label="Move to Trash" variant="ghost" icon={<Icon name="trash" size={16} />} isDisabled={working !== undefined} onClick={() => trash()} />
            </>
          }
        />
      ) : null}

      <div className="lib-table" data-show-types={types.length ? "" : undefined}>
        <div className="lib-row lib-columns t-meta">
          <span className="lib-check">
            <CheckboxInput label="Select all" isLabelHidden isDisabled={rows.length === 0} value={allVisible ? true : selectedRows.length > 0 ? "indeterminate" : false}
              onChange={() => setSelected(allVisible ? new Set() : new Set(rows.map((r) => r.id)))} />
          </span>
          <span className="lib-icon" />
          <span className="lib-title">Name</span>
          <span className="lib-kind">Type</span>
          <span className="lib-location">Location</span>
          <span className="lib-date">Edited</span>
          <span className="lib-date">Created</span>
        </div>
        {/* Die Zeilen von vorhin bleiben stehen: Ausgewähltes ist sonst nicht zu sehen (Astra, E14-004). */}
        {failed ? (
          <div className="lib-failed"><LoadFailure label={items === undefined ? "the library" : "the latest changes"} retry={() => setRevision((r) => r + 1)} /></div>
        ) : null}
        {failed && items === undefined ? null : items !== undefined && rows.length === 0 ? (
          <div className="lib-empty">
            <BasedEmpty
              {...(total === 0 ? { figure: <EmptyDesk area="library" /> } : { icon: <Icon name="search" /> })}
              title={total === 0 ? "Nothing here yet" : "Nothing matches"}
              description={total === 0 ? "Pages, databases and rows you create show up here." : "Try a different search or clear the filters."}
              {...(filtered && total > 0 ? { action: { label: "Clear search and filters", onClick: () => { setText(""); clearFilters(); } } } : {})}
            />
          </div>
        ) : (
          <VirtualList revealIndex={keys.revealIndex} className="lib-list" role="list" aria-label="Library items" count={rows.length} rowHeight={height} rowKey={(i) => rows[i]!.id} renderRow={renderRow} overscan={12} />
        )}
      </div>

      <AreaKeys testID="library-keys" hints={rows.length ? libraryHints : emptyHints} />
      {dialogs}
    </div>
  );
}
