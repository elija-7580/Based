// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bauen: rechts neben der Seite steht, was sich am gewählten Baustein, an der Seite und an der App einstellen lässt.
// Alles gilt sofort und lässt sich mit ⌘Z zurücknehmen, ein „Save“ gibt es nicht.
import { dbops, type WorkspaceStore } from "@based/core";
import type { AppDatabase, AppEdit } from "@based/brain/apps";
import { APP_ICONS, APP_VIEWS, liveDatabase, relationsTo, type AppBlock, type AppInfo, type AppPage } from "@based/brain/apps/model";
import { BasedButton, BasedCheck, BasedField, BasedIconButton, BasedLinkRow, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { useEffect, useState, type DragEvent, type ReactNode } from "react";
import { Icon } from "../icons.js";
import { slots } from "../slots.js";
import { appIcon } from "./look.js";
import { ADDABLE, NEEDS_LIST, VIEW_LABELS, blockLabel, databaseName, type Addable } from "./parts.js";

export type Tab = "block" | "page" | "app";

export interface EditPanelProps {
  store: WorkspaceStore;
  app: AppInfo;
  page: AppPage;
  block: AppBlock | undefined;
  databases: readonly AppDatabase[];
  tab: Tab;
  onTab: (t: Tab) => void;
  onSelect: (blockID: string | undefined) => void;
  onAdd: (a: Addable) => void;
  onDragAdd: (e: DragEvent, a: Addable) => void;
  onAddPage: () => void;
  onOpenPageOf: (pageID: string) => void;
  onOpenPage: (id: string) => void;
  edit: (...edits: AppEdit[]) => Promise<boolean>;
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => <section className="app-panel-group"><h3 className="t-section">{title}</h3>{children}</section>;

/** Name mit eigenem Entwurf: gespeichert wird beim Verlassen oder mit Enter, nicht bei jedem Buchstaben. */
function NameField({ label, value, placeholder, allowEmpty = false, onSave }: { label: string; value: string; placeholder?: string; allowEmpty?: boolean; onSave: (v: string) => unknown }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const save = () => { const next = draft.trim(); if (next === value) return; if (next || allowEmpty) void onSave(next); else setDraft(value); };
  return <div onBlur={save}><BasedField label={label} value={draft} onChange={setDraft} onEnter={save} {...(placeholder ? { placeholder } : {})} /></div>;
}

export function EditPanel(p: EditPanelProps) {
  const { tab, onTab } = p;
  return (
    <aside className="app-panel" aria-label="Edit app" data-testid="app-panel">
      <BasedSwitcher label="What to edit" fill value={tab} onChange={(id) => onTab(id as Tab)} items={[{ id: "block", label: "Blocks" }, { id: "page", label: "Page" }, { id: "app", label: "App" }]} />
      {tab === "block" ? <BlockTab {...p} /> : tab === "page" ? <PageTab {...p} /> : <AppTab {...p} />}
    </aside>
  );
}

function BlockTab({ store, page, block, databases, onSelect, onAdd, onDragAdd, edit }: EditPanelProps) {
  if (!block) return (
    <Group title="Add a block">
      <ul className="apps-rows" data-testid="app-add">
        {ADDABLE.map((a) => {
          const missing = NEEDS_LIST.has(a.kind) && !page.list ? "Needs a list" : a.kind === "database" && !databases.length ? "No database yet" : undefined;
          return <li key={a.key} draggable={!missing} onDragStart={(e) => onDragAdd(e, a)}>
            {missing ? <p className="app-add-off t-desc"><Icon name={a.icon} size={16} /><span>{a.label}</span><span className="t-meta">{missing}</span></p>
              : <BasedLinkRow label={a.label} icon={<Icon name={a.icon} size={16} />} onClick={() => onAdd(a)} />}
          </li>;
        })}
      </ul>
      <p className="t-meta">Click a block on the page to change it, or drag it to move it.</p>
    </Group>
  );
  const at = page.blocks.findIndex((b) => b.id === block.id);
  const db = liveDatabase(store, block.databaseID), relations = page.list ? relationsTo(db, page.list.databaseID) : [];
  const view = block.viewBlockID ? dbops.viewsForBlock(store, block.viewBlockID)[0]?.type : undefined;
  const listName = databaseName(store, page.list?.databaseID);
  const set = (change: Omit<Extract<AppEdit, { do: "block" }>, "do" | "blockID">) => edit({ do: "block", blockID: block.id, ...change });
  return <>
    <Group title={blockLabel(store, block)}>
      <NameField key={block.id} label="Title" value={block.title ?? ""} placeholder={blockLabel(store, { ...block, title: "" })} allowEmpty onSave={(title) => set({ title })} />
      {block.kind === "database" ? <>
        <BasedPicker label="Database" value={block.databaseID ?? ""} options={databases.map((d) => ({ id: d.id, label: d.title }))} onChange={(databaseID) => void set({ databaseID })} />
        <BasedPicker label="View" value={view ?? "table"} options={APP_VIEWS.map((v) => ({ id: v, label: VIEW_LABELS[v]! }))} onChange={(v) => void set({ view: v })} />
      </> : null}
      <BasedSwitcher label="Width" value={block.width ?? "half"} onChange={(width) => void set({ width })} items={[{ id: "half", label: "Half width" }, { id: "full", label: "Full width" }]} />
      {page.list && !NEEDS_LIST.has(block.kind) ? <BasedCheck label={`Follow ${listName ?? "the list"}`} description="Show only what belongs to the chosen entry" checked={block.follow !== false} onChange={(follow) => void set({ follow })} /> : null}
      {block.follow !== false && relations.length > 1 ? <BasedPicker label="Connected by" value={relations.find((r) => r.id === block.via)?.id ?? relations[0]!.id} options={relations.map((r) => ({ id: r.id, label: r.name }))} onChange={(via) => void set({ via })} /> : null}
      {block.kind === "database" ? <p className="t-meta">Filters, sorting and columns: change them in the block itself.</p> : null}
    </Group>
    <div className="app-panel-actions">
      <BasedIconButton label="Move up" tooltip="Move up (⌥↑)" icon={<Icon name="up" size={16} />} disabled={at <= 0} onClick={() => void edit({ do: "moveBlock", blockID: block.id, to: at - 1 })} />
      <BasedIconButton label="Move down" tooltip="Move down (⌥↓)" icon={<Icon name="down" size={16} />} disabled={at >= page.blocks.length - 1} onClick={() => void edit({ do: "moveBlock", blockID: block.id, to: at + 1 })} />
      <BasedButton label="Remove" variant="ghost" onClick={() => { onSelect(undefined); void edit({ do: "removeBlock", blockID: block.id }); }} />
      <BasedButton label="Add another block" variant="ghost" onClick={() => onSelect(undefined)} />
    </div>
  </>;
}

function PageTab({ store, app, page, databases, onAddPage, onOpenPageOf, onOpenPage, edit }: EditPanelProps) {
  const at = app.pages.findIndex((x) => x.id === page.id), View = slots.DatabaseView;
  const list = page.list && liveDatabase(store, page.list.databaseID) && store.blocks.has(page.list.blockID) ? page.list : undefined;
  return <>
    <Group title={page.name}>
      <NameField key={page.id} label="Name" value={page.name} onSave={(name) => edit({ do: "page", pageID: page.id, name })} />
      <BasedPicker label="List" value={page.list?.databaseID ?? ""} defaultValue="" emptyLabel="No list" options={[{ id: "", label: "No list" }, ...databases.map((d) => ({ id: d.id, label: d.title }))]}
        onChange={(id) => void edit({ do: "page", pageID: page.id, list: id || null })} />
      <p className="t-meta">Blocks follow the entry you choose in the list.</p>
    </Group>
    {list && View ? <Group title="What the list shows"><div className="app-panel-view"><View store={store} blockID={list.blockID} databaseID={list.databaseID} readOnly={false} inApp="edit" onOpenPage={onOpenPage} /></div></Group> : null}
    <Group title="Pages">
      <ul className="apps-rows">{app.pages.map((x) => <li key={x.id}><BasedLinkRow label={x.name} icon={<Icon name="page" size={16} />} {...(x.id === page.id ? { meta: "Open" } : {})} onClick={() => onOpenPageOf(x.id)} /></li>)}</ul>
      <div className="app-panel-actions">
        <BasedIconButton label="Move page up" icon={<Icon name="up" size={16} />} disabled={at <= 0} onClick={() => void edit({ do: "movePage", pageID: page.id, to: at - 1 })} />
        <BasedIconButton label="Move page down" icon={<Icon name="down" size={16} />} disabled={at >= app.pages.length - 1} onClick={() => void edit({ do: "movePage", pageID: page.id, to: at + 1 })} />
        <BasedButton label="Add page" variant="ghost" onClick={onAddPage} />
        <BasedButton label="Delete page" variant="ghost" disabled={app.pages.length < 2} onClick={() => void edit({ do: "removePage", pageID: page.id })} />
      </div>
    </Group>
  </>;
}

function AppTab({ app, edit }: EditPanelProps) {
  return <Group title="App">
    <NameField label="Name" value={app.name} onSave={(name) => edit({ do: "rename", name })} />
    <div className="app-icons" role="group" aria-label="Icon">
      {APP_ICONS.map((i) => <BasedIconButton key={i} label={i[0]!.toUpperCase() + i.slice(1)} icon={<Icon name={appIcon(i)} size={16} />} pressed={app.icon === i} onClick={() => void edit({ do: "icon", icon: i })} />)}
    </div>
  </Group>;
}
