// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Templates (Elijá, 28.12.2026: „So ähnlich wie Notion Templates“): fertige Seiten und Datenbanken zum Auswählen und
// die eigenen. Links die Karten, rechts hinter einer Linie, was man bekommt. „Save as template…“ im Menü einer Seite
// führt mit `#templates/<Seite>` hierher; das Formular steht dort, wo die neue Karte erscheint.
import { GALLERY_TEMPLATES, TEMPLATE_CATEGORIES, type GalleryTemplate, type SavedTemplate, type TemplateCategory, type TemplatePreview } from "@based/core";
import { BasedButton, BasedCheck, BasedChip, BasedEmpty, BasedField, BasedIconButton, BasedInlineForm, BasedMenu, BasedOfferCard, BasedOfferGrid, BasedShapePicture, BasedToolbar, type BasedDeskTone } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LibraryTabs } from "../components/LibraryTabs.js";
import { LoadProblem } from "../components/LoadProblem.js";
import { Icon } from "../icons.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useAreaSidebarShown } from "../shell/areaSidebar.js";
import { download } from "../shell/download.js";
import { PaneDivider } from "../shell/PaneDivider.js";
import { runUndoable } from "../shell/pageUndo.js";
import type { Navigate } from "../shell/router.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import { guarded } from "../shell/ViewBoundary.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { TemplateSource } from "../worker/protocol.js";
import { TemplatePreviewBody } from "./TemplatePreview.js";
import "./templates.css";

const TONE: Record<TemplateCategory | "own", BasedDeskTone> = { Work: "sky", Personal: "sun", Knowledge: "mint", own: "lilac" };
const NAME_MAX = 120, DESCRIPTION_MAX = 300;

type Entry = { key: string; from: TemplateSource; title: string; description: string; shape: GalleryTemplate["shape"]; tone: BasedDeskTone; own?: SavedTemplate };
const ready = (t: GalleryTemplate): Entry => ({ key: t.id, from: { gallery: t.id }, title: t.title, description: t.description, shape: t.shape, tone: TONE[t.category] });
const mine = (t: SavedTemplate): Entry => ({ key: t.id, from: { saved: t.id }, title: t.name, description: t.description, shape: t.shape, tone: TONE.own, own: t });
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Props {
  client: StoreClient;
  state: ShellState;
  /** Seite, die gerade zur Vorlage werden soll. */
  page?: string | undefined;
  onNavigate: Navigate;
  onOpenPage: (id: string) => void;
}

export const TemplatesScreen = guarded("Templates", Templates);
function Templates({ client, state, page, onNavigate, onOpenPage }: Props) {
  const sideShown = useAreaSidebarShown();
  const revision = useObjectRevision(client);
  const readOnly = state.status.state === "readonly";
  const [own, setOwn] = useState<SavedTemplate[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [category, setCategory] = useState<TemplateCategory | "own">();
  const [text, setText] = useState("");
  const [open, setOpen] = useState<string>();
  const [note, setNote] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.command<SavedTemplate[]>({ op: "templates" }).then((t) => { if (live) { setOwn(t); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, state.ready, revision, attempt]);

  const query = text.trim().toLowerCase();
  const fits = (e: Entry) => !query || `${e.title} ${e.description}`.toLowerCase().includes(query);
  const saved = useMemo(() => (own ?? []).map(mine), [own]);
  const groups = [
    { id: "own" as const, title: "Your templates", entries: saved },
    ...TEMPLATE_CATEGORIES.map((c) => ({ id: c, title: c, entries: GALLERY_TEMPLATES.filter((t) => t.category === c).map(ready) })),
  ].filter((g) => !category || g.id === category).map((g) => ({ ...g, entries: g.entries.filter(fits) }));
  const shown = groups.reduce((n, g) => n + g.entries.length, 0);
  const current = open ? [...saved, ...GALLERY_TEMPLATES.map(ready)].find((e) => e.key === open) : undefined;
  // Der gewählte Filter „Your templates“ hat ohne eigene Vorlagen keinen Knopf mehr zum Lösen.
  useEffect(() => { if (category === "own" && own?.length === 0) setCategory(undefined); }, [category, own]);

  // Mit der Vorschau werden aus drei Spalten eine oder zwei: die gewählte Karte bleibt dabei im Bild.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => root.current?.querySelector(".based-offer[aria-current]")?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [open, saved.length]);

  const close = () => {
    const key = open;
    setOpen(undefined);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-testid="template-${key}"]`)?.focus());
  };
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      const ids: string[] = [];
      for (const f of files) ids.push(...await client.importTemplates(await f.arrayBuffer()));
      setNote(ids.length === 1 ? "Added 1 template." : `Added ${ids.length} templates.`);
      setText("");
      setCategory(undefined);
      setOpen(ids[0]);
    } catch (e) { setNote(reason(e)); }
  };

  const form = page && !readOnly ? <SaveForm key={page} client={client} pageID={page} title={state.titles.get(page) ?? ""}
    onClose={() => onNavigate({ name: "templates" }, { up: true })}
    onSaved={(id, name) => { setNote(`Saved “${name}”.`); setText(""); setCategory(undefined); setOpen(id); onNavigate({ name: "templates" }, { up: true }); }} /> : null;

  return (
    <div className="tpl" ref={root} data-testid="templates" data-loaded={own ? "" : undefined} data-open={current && !form ? "" : undefined}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && current && !form) { e.preventDefault(); close(); } }}>
      <AreaActions count={<p className="t-meta area-count" role="status" aria-live="polite">{note || `${shown} ${shown === 1 ? "template" : "templates"}`}</p>}
        more={readOnly ? undefined : [{ label: "Add from file…", description: "A template someone saved as a file", onSelect: () => file.current?.click() }]} />
      <input ref={file} type="file" accept=".zip" multiple hidden tabIndex={-1} aria-hidden="true" data-testid="templates-file" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
      {form ?? <>
        <BasedToolbar label="Template tools" className="based-tools tpl-tools">
          {sideShown ? null : <LibraryTabs value="templates" onNavigate={(to) => onNavigate(to === "customers" ? { name: "customers", view: "pipelines" } : { name: to })} />}
          <span className="tpl-chips" role="group" aria-label="Kind of template">
          <BasedChip label="All" pressed={!category} onChange={() => setCategory(undefined)} />
          {saved.length ? <BasedChip label="Your templates" pressed={category === "own"} onChange={(on) => setCategory(on ? "own" : undefined)} /> : null}
          {TEMPLATE_CATEGORIES.map((c) => <BasedChip key={c} label={c} pressed={category === c} onChange={(on) => setCategory(on ? c : undefined)} />)}
          </span>
          <span className="based-tools-search"><BasedField type="search" label="Search templates" labelHidden placeholder="Search templates" value={text} onChange={setText} inputRef={search} /></span>
        </BasedToolbar>
        <div className="tpl-panes">
          <div className="tpl-list" data-offers="">
            {failed ? <LoadProblem what="your templates" retry={retry} /> : null}
            {groups.map((g) => g.entries.length ? (
              <section key={g.id} className="tpl-group" aria-labelledby={`tpl-${g.id}`}>
                <h2 id={`tpl-${g.id}`} className="t-heading">{g.title}</h2>
                <BasedOfferGrid label={g.title}>
                  {g.entries.map((e) => <BasedOfferCard key={e.key} title={e.title} description={e.description} selected={e.key === current?.key} testID={`template-${e.key}`}
                    picture={<BasedShapePicture shape={e.shape} tone={e.tone} />} onClick={() => { setNote(""); setOpen(e.key); }} />)}
                </BasedOfferGrid>
              </section>
            ) : null)}
            {shown === 0 ? <BasedEmpty title={`No template matches “${text.trim()}”`} action={{ label: "Clear search", variant: "ghost", onClick: () => { setText(""); setCategory(undefined); search.current?.focus(); } }} /> : null}
            {!saved.length && own && shown > 0 && !query && !category && !readOnly ? <p className="t-desc tpl-hint">To make your own, open any page and choose “Save as template…” in its menu.</p> : null}
          </div>
          {current ? <>
            <PaneDivider initial={0.5} label="Resize templates and preview" storageKey="based.templates.share" />
            <Detail key={current.key} entry={current} client={client} readOnly={readOnly} onClose={close} onOpenPage={onOpenPage} onNote={setNote} />
          </> : null}
        </div>
      </>}
    </div>
  );
}

function Detail({ entry, client, readOnly, onClose, onOpenPage, onNote }: { entry: Entry; client: StoreClient; readOnly: boolean; onClose: () => void; onOpenPage: (id: string) => void; onNote: (text: string) => void }) {
  const [preview, setPreview] = useState<TemplatePreview>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const head = useRef<HTMLHeadingElement>(null);
  const own = entry.own;
  useEffect(() => {
    let live = true;
    client.command<TemplatePreview>({ op: "templatePreview", from: entry.from }).then((p) => { if (live) { setPreview(p); setProblem(""); } }, (e) => { if (live) setProblem(reason(e)); });
    return () => { live = false; };
  }, [client, entry.key, own?.updatedAt, attempt]);
  useEffect(() => head.current?.focus({ preventScroll: true }), []);
  const use = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const id = await client.command<string | undefined>({ op: "useTemplate", from: entry.from });
      if (id) onOpenPage(id);
    } catch (e) { setProblem(reason(e)); } finally { setBusy(false); }
  };
  const run = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { onNote(reason(e)); } };
  if (editing && own) return (
    <section className="tpl-detail" aria-label="Edit template">
      <NameForm title="Edit template" name={own.name} description={own.description} action="Save" onClose={() => setEditing(false)}
        onSubmit={async (name, description) => { await runUndoable(client, { op: "editTemplate", id: own.id, name, description }); setEditing(false); }} />
    </section>
  );
  return (
    <section className="tpl-detail" aria-label="Preview" data-testid="template-preview">
      <header className="tpl-detail-head">
        <h3 className="t-title" tabIndex={-1} ref={head}>{entry.title}</h3>
        <BasedIconButton label="Close preview" icon={<Icon name="close" size={20} />} keys="Escape" onClick={onClose} />
        {entry.description ? <p className="t-desc">{entry.description}</p> : null}
        <div className="tpl-actions">
          {readOnly ? null : <BasedButton label="Use template" variant="primary" busy={busy} disabled={!preview} onClick={() => void use()} />}
          {own && !readOnly ? <BasedMenu label="Template actions" icon={<Icon name="more" size={20} />} items={[
            { label: "Edit name and description…", onSelect: () => setEditing(true) },
            { label: "Save as file", description: "To share it. People and links to your other pages are left out.", onSelect: () => void run(async () => { const f = await client.exportTemplate(own.id); download(f); onNote(f.summary); }) },
            {},
            { label: "Delete template", danger: true, onSelect: () => void run(async () => { onClose(); await runUndoable(client, { op: "deleteTemplate", id: own.id }, "Template deleted"); }) },
          ]} /> : null}
        </div>
      </header>
      {problem ? <p className="t-desc" role="alert">{problem} <BasedButton label="Retry" variant="ghost" onClick={() => { setProblem(""); setAttempt((n) => n + 1); }} /></p>
        : preview ? <TemplatePreviewBody preview={preview} /> : <p className="t-desc" role="status">Loading…</p>}
    </section>
  );
}

function NameForm({ title, subtitle, name: first, description: about, action, children, onSubmit, onClose }: {
  title: string; subtitle?: string; name: string; description: string; action: string; children?: React.ReactNode;
  onSubmit: (name: string, description: string) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(first);
  const [description, setDescription] = useState(about);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (busy) return;
    if (!name.trim()) { setError("Give the template a name."); return; }
    setBusy(true);
    try { await onSubmit(name.trim(), description.trim()); } catch (e) { setError(reason(e)); } finally { setBusy(false); }
  };
  return (
    <BasedInlineForm title={title} subtitle={subtitle} onClose={onClose} busy={busy} onSubmit={() => void submit()} testID="template-form"
      actions={<><BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={onClose} /><BasedButton label={action} variant="primary" busy={busy} keys="Mod+Enter" onClick={() => void submit()} /></>}>
      <BasedField label="Name" value={name} onChange={(v) => { setName(v.slice(0, NAME_MAX)); setError(""); }} onEnter={() => void submit()} {...(error ? { error } : {})} />
      <BasedField label="Description" value={description} placeholder="What is it for?" onChange={(v) => setDescription(v.slice(0, DESCRIPTION_MAX))} onEnter={() => void submit()} />
      {children}
    </BasedInlineForm>
  );
}

function SaveForm({ client, pageID, title, onSaved, onClose }: { client: StoreClient; pageID: string; title: string; onSaved: (id: string, name: string) => void; onClose: () => void }) {
  const [entries, setEntries] = useState(false);
  const [count, setCount] = useState(0);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    client.command<number>({ op: "templateEntries", pageID }).then((n) => { if (live) setCount(n); }, (e) => { if (live) setProblem(reason(e)); });
    return () => { live = false; };
  }, [client, pageID]);
  if (problem) return <BasedEmpty title="This page can’t become a template" description={problem} action={{ label: "Show templates", onClick: onClose }} />;
  return (
    <NameForm title="Save as template" subtitle="A copy of this page and its sub-pages. Later changes to the page don’t change the template." name={title} description="" action="Save template"
      onClose={onClose} onSubmit={async (name, description) => { onSaved(await client.command<string>({ op: "saveTemplate", pageID, name, description, entries }), name); }}>
      {count ? <BasedCheck label={count === 1 ? "Include the 1 database entry" : `Include the ${count} database entries`} description="Off: databases start empty, with the same columns, views and row templates." checked={entries} onChange={setEntries} /> : null}
    </NameForm>
  );
}
