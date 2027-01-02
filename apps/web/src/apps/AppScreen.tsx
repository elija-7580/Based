// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine eigene App: links ihre Liste, daneben die Bausteine zur gewählten Zeile. „Edit app“ macht aus derselben Seite die
// Werkbank: Baustein anklicken, einstellen, ziehen; rechts steht, was es dazu gibt.
import { QueryEngine, dbops, titleOf, type WorkspaceStore } from "@based/core";
import type { AppDatabase, AppEdit } from "@based/brain/apps";
import { appInfo, liveDatabase, type AppBlock, type AppInfo, type AppPage } from "@based/brain/apps/model";
import { BasedButton, BasedEmpty, BasedIconButton, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { LoadProblem } from "../components/LoadProblem.js";
import { Icon } from "../icons.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useDetailKeys } from "../shell/areaKeys.js";
import type { Navigate, Route } from "../shell/router.js";
import { useScreenKeys } from "../shell/screenKeys.js";
import { guarded } from "../shell/ViewBoundary.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { BlockBody, type Row } from "./blocks.js";
import { EditPanel, type Tab } from "./EditPanel.js";
import { ListPane } from "./ListPane.js";
import { ADDABLE, blockLabel, changeApp, databaseName, firstDatabase, newID, openToBuild, useReplica, useWidth, type Addable } from "./parts.js";
import "./apps.css";

interface Props {
  client: StoreClient;
  state: ShellState;
  appID: string;
  pageID: string | undefined;
  rowID: string | undefined;
  onSettle: (r: Route) => void;
  onNavigate: Navigate;
  onOpenPage: (id: string) => void;
}

/** Unter dieser Breite (rem) steht entweder die Liste oder der Eintrag da. */
const SPLIT = 44;
/** Ab hier passen Liste, Seite und Werkzeuge nebeneinander. */
const WORKBENCH = 72;
const DRAG = "application/x-based-app-block";
/** Zuletzt gewählte Zeile je Seite, solange die App offen ist: zurück in „People“ steht wieder dieselbe Person da. */
const lastRow = new Map<string, string>();

export const AppScreen = guarded("App", Screen);
function Screen(p: Props) {
  const { store, failed, retry } = useReplica(p.client, p.state.ready ? p.appID : undefined);
  if (failed) return <div className="content"><LoadProblem what="this app" retry={retry} /></div>;
  if (!store) return <div className="screen-loading" role="status" aria-label="Loading app" />;
  const app = appInfo(store, p.appID);
  if (!app || store.blocks.get(p.appID)?.trashedAt !== undefined) {
    const list = { label: "Show apps", onClick: () => p.onNavigate({ name: "apps" }) };
    return (
      <div className="content"><BasedEmpty icon={<Icon name="apps" size={20} />} headingLevel={2} title="This app was deleted"
        {...(app && p.state.status.state !== "readonly" ? { action: { label: "Restore", onClick: () => void changeApp(p.client, { op: "restore", id: p.appID }, "App restored") }, secondary: list } : { action: list })} /></div>
    );
  }
  return <Loaded {...p} store={store} app={app} />;
}

function Loaded({ client, state, store, app, pageID, rowID, onSettle, onNavigate, onOpenPage }: Props & { store: WorkspaceStore; app: AppInfo }) {
  const readOnly = state.status.state === "readonly";
  const root = useRef<HTMLDivElement>(null);
  const [measure, width] = useWidth();
  const [editing, setEditing] = useState(() => openToBuild.delete(app.id) && !readOnly);
  const [selected, setSelected] = useState<string>();
  const [tab, setTab] = useState<Tab>("block");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const page = app.pages.find((x) => x.id === pageID) ?? app.pages[0];

  const list = page?.list, listDB = liveDatabase(store, list?.databaseID);
  const view = list ? dbops.viewsForBlock(store, list.blockID)[0] : undefined;
  const revision = store.revision;
  const rows = useMemo(() => (view && listDB ? new QueryEngine(store).run(view, search).rows : []), [store, revision, view, listDB, search]);
  const split = (width ?? SPLIT) >= SPLIT;
  const alive = (id: string | undefined) => { const b = id ? store.blocks.get(id) : undefined; return b && b.trashedAt === undefined && b.parent === "d:" + list?.databaseID ? b.id : undefined; };
  // Eine gelöschte Zeile in der Adresse zählt nicht; im breiten Fenster steht immer eine da.
  const current = !listDB ? undefined : alive(rowID) ?? (split || editing ? alive(page && lastRow.get(page.id)) ?? rows[0]?.id : undefined);
  const row: Row | undefined = current ? { id: current, title: titleOf(store, current) || "Untitled" } : undefined;
  useEffect(() => { if (page && current) lastRow.set(page.id, current); }, [page?.id, current]);
  useEffect(() => { setSearch(""); setAdding(false); setSelected(undefined); }, [page?.id]);

  const at = (to: { page?: string | undefined; row?: string | undefined }): Route => ({ name: "app", id: app.id, ...(to.page ? { page: to.page } : {}), ...(to.row ? { row: to.row } : {}) });
  const openPageOf = (id: string) => onNavigate(at({ page: id }));
  const pick = (id: string) => { const r = at({ page: page!.id, row: id }); if (split) onSettle(r); else onNavigate(r); };

  const edit = useCallback((...edits: AppEdit[]) => changeApp(client, { op: "edit", id: app.id, edits }), [client, app.id]);
  const [databases, setDatabases] = useState<AppDatabase[]>([]);
  useEffect(() => {
    if (!editing) return;
    let live = true;
    client.apps<AppDatabase[]>({ op: "databases" }).then((d) => { if (live) setDatabases(d); }, () => undefined);
    return () => { live = false; };
  }, [client, editing, state.outline]);
  const block = page?.blocks.find((b) => b.id === selected);
  const select = (id: string | undefined) => { setSelected(id); if (id) setTab("block"); };
  const add = async (a: Addable, to?: number) => {
    if (!page) return;
    const id = newID(), databaseID = a.kind === "database" ? firstDatabase(store, page, databases) : undefined;
    if (await edit({ do: "addBlock", pageID: page.id, id, kind: a.kind, ...("view" in a ? { view: a.view } : {}), ...(databaseID ? { databaseID } : {}), ...(to !== undefined ? { at: to } : {}), ...(page.list && a.kind === "database" && !databases.find((d) => d.id === databaseID)?.relations.some((r) => r.databaseID === page.list!.databaseID) ? { follow: false } : {}) })) select(id);
  };
  const addPage = async () => { const id = newID(); if (await edit({ do: "addPage", id, name: `Page ${app.pages.length + 1}` })) { openPageOf(id); setTab("page"); } };
  const toggle = () => { setEditing((on) => !on); setSelected(undefined); setTab("block"); };
  const back = useCallback(() => { if (editing) setEditing(false); else if (!split && rowID && page) onNavigate(at({ page: page.id }), { up: true }); else onNavigate({ name: "apps" }, { up: true }); }, [editing, split, rowID, page?.id, onNavigate]);
  useDetailKeys(back);
  useScreenKeys(root, {
    ...(readOnly ? {} : { [ACTION_KEYS.edit]: toggle }),
    ...(listDB && !readOnly && !editing ? { [ACTION_KEYS.create]: () => setAdding(true) } : {}),
    ...Object.fromEntries(app.pages.slice(0, 9).map((x, i) => [String(i + 1), () => openPageOf(x.id)])),
  });

  const listShown = !!listDB && (split ? !editing || (width ?? 0) >= WORKBENCH : !editing && !row);
  const pageShown = !!page && (split || editing || !listDB || !!row);
  const listName = databaseName(store, list?.databaseID) ?? "List";
  const tabs = app.pages.map((x) => ({ id: x.id, label: x.name }));

  return (
    <div className="app-screen" ref={(el) => { root.current = el; }} data-editing={editing ? "" : undefined} data-testid="app-screen" data-app={app.id}>
      <AreaActions main={readOnly ? undefined : editing ? { label: "Done", icon: <Icon name="check" size={16} />, onClick: toggle, keys: ACTION_KEYS.edit } : { label: "Edit app", icon: <Icon name="edit" size={16} />, onClick: toggle, keys: ACTION_KEYS.edit }}
        more={readOnly ? undefined : [
          { label: "Duplicate app", onSelect: () => { const id = newID(); void changeApp(client, { op: "duplicate", id: app.id, newID: id }, "App duplicated").then((ok) => { if (ok) onNavigate({ name: "app", id }); }); } },
          {},
          { label: "Delete app", description: "Your databases stay", danger: true, onSelect: () => void changeApp(client, { op: "remove", id: app.id }, "App deleted").then((ok) => { if (ok) onNavigate({ name: "apps" }); }) },
        ]} />
      <div className="app-frame" ref={measure} data-narrow={split ? undefined : ""}>
        {width === undefined ? null : <>
          {tabs.length > 1 && !(!split && row && !editing) ? <div className="app-tabs">
            {tabs.length <= 5 && split ? <BasedSwitcher label="Pages" value={page!.id} onChange={openPageOf} items={tabs} testID="app-pages" />
              : <BasedPicker label="Page" brief value={page!.id} options={tabs} onChange={openPageOf} testID="app-pages" />}
          </div> : null}
          <div className="app-panes">
            {listShown ? <ListPane key={page!.id} store={store} db={listDB} view={view} rows={rows} search={search} onSearch={setSearch} name={listName} rowID={current} readOnly={readOnly} onPick={pick} opens={!split} adding={adding} onAdding={setAdding} /> : null}
            {pageShown && listDB && !rows.length && !search && !row && !editing ? <main className="app-main" data-testid="app-page">
              <BasedEmpty icon={<Icon name="plus" size={20} />} headingLevel={2} title={`Nothing in ${listName} yet`}
                {...(readOnly ? {} : { action: { label: "Add entry", onClick: () => setAdding(true) } })} />
            </main> : pageShown ? <main className="app-main" data-testid="app-page" data-row={row ? "" : undefined}>
              {row ? <header className="app-row-head">
                {!split && !editing ? <BasedIconButton label={`Back to ${listName}`} icon={<Icon name="back" size={16} />} onClick={back} /> : null}
                <h2 className="t-heading">{row.title}</h2>
                <BasedButton label="Open page" variant="ghost" onClick={() => onOpenPage(row.id)} />
              </header> : null}
              <Blocks {...{ client, store, page, row, readOnly, onNavigate, onOpenPage, editing, selected, select, edit }} onEdit={toggle} onDropNew={(key, to) => { const a = ADDABLE.find((x) => x.key === key); if (a) void add(a, to); }} />
            </main> : !page ? <main className="app-main"><BasedEmpty icon={<Icon name="apps" size={20} />} headingLevel={2} title="This app has no pages" {...(readOnly ? {} : { action: { label: "Add page", onClick: () => { setEditing(true); void addPage(); } } })} /></main> : null}
            {editing && page ? <EditPanel {...{ store, app, page, block, databases, tab, edit, onOpenPage }} onTab={setTab} onSelect={select} onAdd={(a) => void add(a)} onAddPage={() => void addPage()} onOpenPageOf={openPageOf}
              onDragAdd={(e, a) => { e.dataTransfer.setData(DRAG, "new:" + a.key); e.dataTransfer.effectAllowed = "copyMove"; }} /> : null}
          </div>
        </>}
      </div>
    </div>
  );
}

interface BlocksProps {
  client: StoreClient;
  store: WorkspaceStore;
  page: AppPage;
  row: Row | undefined;
  readOnly: boolean;
  onNavigate: Navigate;
  onOpenPage: (id: string) => void;
  editing: boolean;
  selected: string | undefined;
  select: (id: string | undefined) => void;
  edit: (...edits: AppEdit[]) => Promise<boolean>;
  onDropNew: (key: string, to: number) => void;
  onEdit: () => void;
}

function Blocks({ page, editing, selected, select, edit, onDropNew, onEdit, ...rest }: BlocksProps) {
  const { store, readOnly } = rest;
  const grid = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const { blocks } = page;
  const focusBlock = (id: string | undefined) => requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(id ? `[data-block="${CSS.escape(id)}"]` : "[data-block]")?.focus());

  // Nebeneinander entscheidet links/rechts, bei voller Breite oben/unten.
  const behind = (e: DragEvent, el: Element) => {
    const box = el.getBoundingClientRect();
    return box.width < (grid.current?.clientWidth ?? 0) * 0.75 ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2;
  };
  const over = (e: DragEvent<HTMLElement>, b: AppBlock) => {
    if (!editing || !e.dataTransfer.types.includes(DRAG)) return;
    e.preventDefault();
    e.stopPropagation();
    const after = behind(e, e.currentTarget);
    if (drop?.id !== b.id || drop.after !== after) setDrop({ id: b.id, after });
  };
  const dropped = (e: DragEvent) => {
    const what = e.dataTransfer.getData(DRAG);
    if (!what) return;
    e.preventDefault();
    e.stopPropagation();
    // Es zählt, wo losgelassen wurde. `drop` ist nur die Anzeige und bei schnellem Loslassen noch nicht gezeichnet:
    // Der Baustein landete dann am Ende (WebKit, 29.12.2026). Zwischen zwei Bausteinen gilt die letzte Anzeige.
    const el = (e.target as Element).closest?.("[data-block]");
    const at = el && blocks.some((b) => b.id === el.getAttribute("data-block")) ? { id: el.getAttribute("data-block")!, after: behind(e, el) } : drop;
    const target = at ? blocks.findIndex((b) => b.id === at.id) + (at.after ? 1 : 0) : blocks.length;
    setDrop(undefined);
    if (what.startsWith("new:")) return onDropNew(what.slice(4), target);
    const from = blocks.findIndex((b) => b.id === what);
    const to = from >= 0 && from < target ? target - 1 : target;
    if (from >= 0 && from !== to) void edit({ do: "moveBlock", blockID: what, to });
  };
  const onKey = (e: KeyboardEvent, b: AppBlock, i: number) => {
    if (!editing || e.target !== e.currentTarget) return;
    const move = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (move && e.altKey) {
      e.preventDefault();
      if (blocks[i + move]) void edit({ do: "moveBlock", blockID: b.id, to: i + move }).then(() => focusBlock(b.id));
    } else if (move) { e.preventDefault(); e.stopPropagation(); if (blocks[i + move]) focusBlock(blocks[i + move]!.id); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(selected === b.id ? undefined : b.id); }
    else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      e.stopPropagation();
      if (selected === b.id) select(undefined);
      void edit({ do: "removeBlock", blockID: b.id }).then(() => focusBlock((blocks[i + 1] ?? blocks[i - 1])?.id));
    }
  };

  if (!blocks.length) return (
    <div className="app-blank" data-drop={drop ? "" : undefined} onDragOver={(e) => { if (editing && e.dataTransfer.types.includes(DRAG)) e.preventDefault(); }} onDrop={dropped}>
      <BasedEmpty icon={<Icon name="apps" size={20} />} headingLevel={2} title="Nothing on this page yet"
        {...(editing ? { description: "Choose a block or drag it here." } : readOnly ? {} : { action: { label: "Edit app", onClick: onEdit } })} />
    </div>
  );
  return (
    <div className="app-blocks" ref={grid} onDragOver={(e) => { if (editing && e.dataTransfer.types.includes(DRAG)) e.preventDefault(); }} onDrop={dropped}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined); }}>
      {blocks.map((b, i) => {
        const name = blockLabel(store, b), on = editing && selected === b.id, db = b.kind === "database" ? liveDatabase(store, b.databaseID) : undefined;
        return (
          <section key={b.id} className="app-block" aria-label={name} data-block={b.id} data-kind={b.kind} data-width={b.width ?? "half"} data-selected={on ? "" : undefined} data-drop={drop?.id === b.id ? (drop.after ? "after" : "before") : undefined}
            {...(editing ? { tabIndex: 0, onKeyDown: (e: KeyboardEvent) => onKey(e, b, i), onClick: () => { if (!on) select(b.id); } } : {})} onDragOver={(e) => over(e, b)}>
            <header className="app-block-head" draggable={editing} onDragStart={(e) => { e.dataTransfer.setData(DRAG, b.id); e.dataTransfer.effectAllowed = "copyMove"; }} onDragEnd={() => setDrop(undefined)}>
              <h3 className="t-section">{name}</h3>
              {!editing && db ? <BasedIconButton label={`Open ${databaseName(store, db.id)}`} icon={<Icon name="right" size={16} />} onClick={() => rest.onOpenPage(db.blockID)} /> : null}
            </header>
            <Quiet still={editing && !on}><Suspense fallback={<p className="t-desc" aria-busy="true">Loading…</p>}><BlockBody {...rest} tools={on} page={page} block={b} /></Suspense></Quiet>
          </section>
        );
      })}
    </div>
  );
}

/** Beim Bauen wählt ein Klick den Baustein; sein Inhalt ist erst bedienbar, wenn er gewählt ist (Filter, Spalten). */
const Quiet = ({ still, children }: { still: boolean; children: ReactNode }) => <div className="app-block-body" inert={still}>{children}</div>;
