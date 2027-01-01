// Phase 2: @based/database-ui im DatabaseView-Steckplatz der Shell. Ganze Datenbankseiten zeigen den Titel schon in
// der Shell (showTitle aus), Inline-Datenbanken im Editor mit Titel und begrenzter Höhe.
// Zeilen öffnen je Ansicht als Side Peek, Center Peek oder ganze Seite (database/RowPeek.tsx); die Formular-Ansicht
// kommt aus Astryx-Formkomponenten (database/FormView.tsx).
import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { attachWheelPassThrough } from "./database/wheelPassThrough.js";
import { cellDrafts } from "./shell/cellDrafts.js";
import { weekStartPref } from "./shell/storage.js";
import { aiSetting } from "./shell/ai.js";
import { isRunsDatabase, isTaskTracker, parseObjectLink, plainText, viewsForBlock } from "@based/core";
import { AreaKeys } from "./shell/AreaFootKeys.js";
import { DatabaseView, DBContext, RowProperties, ShellSlots, SystemFields, useDatabaseContext, type FormRenderProps, type MentionHost, type PeekOptions, type RowActions, type SystemFieldsProps, type SystemListProps } from "@based/database-ui";
import "@based/database-ui/styles.css";
// BSD-280: Formular-Ansicht (Astryx-Formfelder) erst bei Bedarf laden.
const FormView = lazy(() => import("./database/FormView.js").then((m) => ({ default: m.FormView })));
import { InPeek, RowPeek } from "./database/RowPeek.js";
import { linkOf, routeOfObject } from "./shell/objects.js";
import { routeToHash } from "./shell/router.js";
import { ObjectPicker } from "./components/ObjectPicker.js";
import { mentionTypes } from "./components/useComposeMention.js";
import { copyNote, copyWithNote } from "./components/CopyNote.js";
import { asNewTabs, wantsNewTab, wantsSplit } from "./shell/newTabIntent.js";
import { assets } from "./assetBridge.js";
import { chatCanWrite, chatWrite } from "./chat/load.js";
import { BrainClient } from "./brain/client.js";
import { editorClient } from "./editorSlot.js";
import { ASSET_URL_PREFIX } from "@based/editor";
import type { DatabaseViewProps } from "./slots.js";
import { useAssignees } from "./tasks/assignees.js";
import { sharedObjectActions } from "./shell/objects.js";
import { NativeFields } from "./mobile/NativeFields.js";
import { NativeList } from "./mobile/NativeList.js";
import { nativeScreens } from "./mobile/nativeScreens.js";
import { useIsPhone } from "./phone/usePhoneLayout.js";
import { viewKeyHints } from "./database/viewKeys.js";

/** Offener Peek je Datenbank-Block, pro Browser-Tab (überlebt Neuladen). */
function peekStorage(blockID: string): NonNullable<PeekOptions["storage"]> {
  const key = "based.peek." + blockID;
  return {
    get() { try { return sessionStorage.getItem(key); } catch { return null; } },
    set(v) { try { if (v === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, v); } catch { /* nur für diese Sitzung */ } },
  };
}

/**
 * Zuletzt gewählte Ansicht der Aufgaben und Läufe, je Gerät: Board und Gantt standen nach dem Neuladen wieder auf „All
 * tasks“ (Astra, 26.12.2026, Befund 21). Eine gelöschte Ansicht fällt auf die erste zurück.
 */
const lastView = {
  get(blockID: string) { try { return localStorage.getItem("based.lastView." + blockID) ?? undefined; } catch { return undefined; } },
  set(blockID: string, viewID: string) { try { localStorage.setItem("based.lastView." + blockID, viewID); } catch { /* nur für diese Sitzung */ } },
};
/** Dasselbe am Handy, nur bis die App neu lädt. */
const visited = new Map<string, string>();

/** Abnahme G-3: „@“ in einer Textzelle öffnet dieselbe Auswahl wie in Kommentaren; ein erwähntes Ding öffnet seine Heimat. */
const mentions: MentionHost = {
  picker: ({ onPick, onClose }) => {
    const client = editorClient();
    return client ? <ObjectPicker client={client} title="Mention" action="Insert" types={mentionTypes} onPick={onPick} onClose={onClose} /> : null;
  },
  href: (link) => {
    const ref = parseObjectLink(link), route = ref && routeOfObject(ref);
    return route ? "#" + routeToHash(route) : undefined;
  },
};

const renderSystemFields = (p: SystemFieldsProps) => <NativeFields {...p} />;
const renderForm = (p: FormRenderProps) => <Suspense fallback={<div className="screen-loading" role="status" aria-label="Loading form" />}><FormView {...p} /></Suspense>;
const renderAppForm = (p: FormRenderProps) => renderForm({ ...p, fill: true });
const renderAppFormEditor = (p: FormRenderProps) => renderForm({ ...p, fill: false });

export function ShellDatabaseView({ store, blockID, rowID, databaseID, readOnly, onOpenPage, asPage, narrowList, scope, excludeRows, historyEntry, createRowRef, native, drawn, inApp }: DatabaseViewProps) {
  // Ganze Seite: Datenbankseite, oder eine Inline-Datenbank, die per „Open as full page“ als Seite offen ist (BSD-255).
  const fullPage = store.blocks.get(blockID)?.type === "databasePage" || asPage === true;
  // BSD-205: Wochenbeginn aus Einstellungen → Language & region (sonst aus der Sprache des Systems).
  const weekStart = useSyncExternalStore(weekStartPref.subscribe, weekStartPref.get);
  const nested = useContext(InPeek), phone = useIsPhone();
  // iPhone-App: Eine Zeile ist eine Seite und schiebt sich herein, statt im Fenster darüber zu liegen.
  const pushed = phone && nativeScreens();
  const peek = useMemo<PeekOptions | undefined>(() => (nested || pushed ? undefined : {
    storage: peekStorage(blockID),
    bypass: () => wantsNewTab() || wantsSplit(),
    render: (p) => <RowPeek {...p} databaseTitle={plainText(store.databases.get(databaseID)?.title) || "Untitled"} readOnly={readOnly} onOpenPage={onOpenPage} />,
  }), [nested, pushed, blockID, databaseID, store, readOnly, onOpenPage]);
  // BSD-213: Sammelaktionen für ausgewählte Zeilen – in Hintergrund-Tabs öffnen, Links kopieren.
  const rowActions = useMemo<RowActions>(() => ({
    ...(onOpenPage ? { openInTabs: (ids: string[]) => asNewTabs(() => ids.forEach((id) => onOpenPage(id))) } : {}),
    copyLinks: (ids: string[]) => {
      void copyWithNote(ids.map((id) => linkOf({ type: "page", id })).join("\n"), ids.length === 1 ? "Link copied." : `${ids.length} links copied.`);
    },
    // Review 3: dieselben Befehle wie der Rechtsklick auf eine Seite (Connected, verknüpfte Aufgabe, Dev Log …)
    menu: (rowID: string) => sharedObjectActions({ type: "page", id: rowID }, document.body).map((a) => ({ label: a.label, run: a.run })),
  }), [onOpenPage]);
  const files = useMemo(() => {
    const a = assets();
    return a ? { upload: async (f: File) => (await a.uploadFile(f)).slice(ASSET_URL_PREFIX.length), open: (id: string, wanted?: () => boolean) => a.resolveFileUrl(ASSET_URL_PREFIX + id, wanted), failed: copyNote } : undefined;
  }, []);
  // BSD-225 Teil 2: „Autofill with AI“ im Property-Menü über das eingestellte Modell (wie „Ask AI“ im Editor)
  const aiOn = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const ai = useMemo(() => {
    const client = editorClient();
    return client && aiOn ? { write: (system: string, prompt: string, signal: AbortSignal) => chatWrite(client, system, prompt, signal), available: () => chatCanWrite(client) } : undefined;
  }, [aiOn]);
  // BSD-216: andere Datenbanken als Dashboard-Quelle (wie „Linked view of database“ im Editor)
  const databases = useMemo(() => {
    const client = editorClient();
    const pageID = store.blocks.get(blockID)?.type === "databasePage" ? blockID : store.containingPage(blockID) ?? blockID;
    return client ? { list: async () => (await client.listDatabases("", 500)).map((d) => ({ id: d.id, title: d.title, ...(d.path ? { path: d.path } : {}) })), include: (id: string) => client.includeDatabase(pageID, id) } : undefined;
  }, [store, blockID]);
  // BSD-666: Relationsziele führt die Replik nur mit den verknüpften Zeilen; der Picker fragt den Worker.
  const relations = useMemo(() => {
    const client = editorClient();
    const pageID = rowID ?? (store.blocks.get(blockID)?.type === "databasePage" ? blockID : store.containingPage(blockID) ?? blockID);
    return client ? {
      candidates: (databaseID: string, query: string, limit: number, exclude: string[]) => client.relationCandidates(pageID, databaseID, query, limit, exclude),
      includeTarget: (databaseID: string) => client.relationTarget(pageID, databaseID),
    } : undefined;
  }, [store, blockID, rowID]);
  // BSD-216: bekannte Personen (Agent Brain „People“) für die Personen-Auswahl
  const people = useMemo(() => {
    const client = editorClient();
    return client ? () => new BrainClient(client).personNames() : undefined;
  }, []);
  // Aufgaben-Tracker (11.12.2026): Agenten und Squads als Zuständige in Personen-Feldern
  const tracker = isTaskTracker(store.blocks.get(store.databases.get(databaseID)?.blockID ?? blockID));
  // Datenbank der Läufe (24.12.2026): das Feld „Agent“ zeigt die Namen der Agenten wie im Tracker
  const runs = isRunsDatabase(store.blocks.get(store.databases.get(databaseID)?.blockID ?? blockID));
  const { assignees, version } = useAssignees(editorClient(), tracker || runs);
  const listed = !!native && pushed && !nested && fullPage;
  const wrap = useRef<HTMLDivElement>(null);
  // Audit A20: die Tastenleiste folgt der gezeigten Ansicht (Board öffnet mit Enter, Tabelle bearbeitet)
  // Am Handy beginnt eine Datenbank mit ihrer ersten Ansicht. Wer aus einem Eintrag zurückkommt, steht aber wieder in der
  // gewählten (Astra, 28.12.2026, N022): gemerkt nur, bis die App neu lädt.
  const kept = fullPage && !nested && (tracker || runs);
  const keepView = kept && !phone;
  const [viewID, setViewID] = useState(() => (keepView ? lastView.get(blockID) : kept ? visited.get(blockID) : undefined));
  const onViewChange = useCallback((id: string) => {
    setViewID(id);
    if (keepView) lastView.set(blockID, id);
    else if (kept) visited.set(blockID, id);
  }, [keepView, kept, blockID]);
  const shownView = (viewID ? store.views.get(viewID) : undefined)
    ?? viewsForBlock(store, blockID)[0] ?? [...store.views.values()].find((v) => v.databaseID === databaseID && v.widgetOf === undefined);
  const keyHints = fullPage && !tracker && !nested ? viewKeyHints(shownView?.type) : [];
  useEffect(() => (!fullPage && wrap.current ? attachWheelPassThrough(wrap.current) : undefined), [fullPage]);
  if (rowID) {
    return <ShellSlots.Provider value={{ files, people, assignees, relations, mentions, cellDrafts, ...(drawn ? { renderSystemFields } : {}) }}>
      <PageProperties store={store} databaseID={databaseID} rowID={rowID} readOnly={readOnly}
        onOpenPage={onOpenPage} weekStart={weekStart} />
    </ShellSlots.Provider>;
  }
  return (
    <>
    <div ref={wrap} data-view-keys={keyHints.length ? "" : undefined} className={fullPage ? "shell-database full" : "shell-database inline"}>
      <DatabaseView historyEntry={historyEntry} createRowRef={createRowRef} key={tracker || runs ? version : ""} {...(tracker ? { noun: ["task", "tasks"] as const, typeToEdit: !fullPage } : runs ? { noun: ["run", "runs"] as const } : {})} phone={phone && !nested} narrowList={narrowList} store={store} databaseID={databaseID} blockID={blockID} readOnly={readOnly} onOpenPage={onOpenPage} showTitle={!fullPage && !inApp} tools={inApp !== "use"} inline={!fullPage && !nested} {...(fullPage || !nested ? {} : { height: "calc(var(--space-8) * 7)" })} peek={peek} renderForm={inApp === "use" ? renderAppForm : inApp === "edit" ? renderAppFormEditor : renderForm} renderSystemList={listed ? (p: SystemListProps) => <NativeList frame={native!} list={p} /> : undefined} files={files} weekStart={weekStart} rowActions={rowActions} ai={ai} databases={databases} people={people} assignees={assignees} relations={relations} mentions={mentions} cellDrafts={cellDrafts} scope={scope} excludeRows={excludeRows} startView={kept ? viewID : undefined} onViewChange={onViewChange} />
    </div>
    {/* Die Tasten der Datenbank, sichtbar unter einer ganzen Seite (Tasks hat eine eigene Leiste) */}
      {keyHints.length ? <AreaKeys testID="database-keys" hints={keyHints} /> : null}
    </>
  );
}

function PageProperties({ store, databaseID, rowID, readOnly, onOpenPage, weekStart }:
  Pick<DatabaseViewProps, "store" | "databaseID" | "readOnly" | "onOpenPage"> &
  { rowID: string; weekStart: number | undefined }) {
  const ctx = useDatabaseContext(store, databaseID, { readOnly, onOpenPage, weekStart });
  // iPhone-App: dieselben Felder, gezeichnet von iOS.
  const Fields = useContext(ShellSlots).renderSystemFields ? SystemFields : RowProperties;
  return ctx ? <DBContext.Provider value={ctx}><Fields rowID={rowID} /></DBContext.Provider> : null;
}
