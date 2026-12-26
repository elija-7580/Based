// Phase 2: @based/editor in den PageEditor-Steckplatz der Shell. Theme folgt dem Wurzel-Attribut data-theme;
// Inline-Datenbanken rendert der DatabaseView-Steckplatz (sobald @based/database-ui eingesteckt ist), Gleichungen
// KaTeX offline (BSD-10, src/equation.tsx). Erwähnungen, Seitensuche und Backlinks kommen aus dem Store-Worker
// (shell/pageDirectory.ts); Synced Blocks von anderen Seiten holt `loadSynced` in die Seiten-Replik.
import { copyWithNote } from "./components/CopyNote.js";
import { aiSetting } from "./shell/ai.js";
import { routeToHash } from "./shell/router.js";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BlockEditor, textDocName, type BoardEmbed, type DatabaseRenderProps, type EquationRenderProps } from "@based/editor";
import { migrateEditorPref } from "./shell/storage.js";
import { assets } from "./assetBridge.js";
import { EmbeddedBoard } from "./components/Embedded.js";
import "./assets.css";
import { Connected } from "./components/Connected.js";
import { Backlinks } from "./components/Backlinks.js";
import { Equation, loadTeX, renderTeX, texReady } from "./equation.js";
import { createMeetingHost, type WebMeetingHost } from "./meeting/host.js";
import { featureVisible, hiddenBlockTypes } from "./shell/beta.js";

const HIDDEN_BLOCKS = hiddenBlockTypes();
import { BrainClient } from "./brain/client.js";
import { chatCanWrite, chatWrite } from "./chat/load.js";
import { editorAI } from "./editorAI.js";
import { embedSource } from "./embedSource.js";
import { linkPreviewFetcher } from "./linkPreview.js";
import { ShellPageDirectory } from "./shell/pageDirectory.js";
import { objectDirectory } from "./shell/objectDirectory.js";
import { registerBuiltinObjectSources } from "./shell/objectSources.js";
import { pushOpenLinks } from "./shell/openLinks.js";
import type { ObjectDirectory } from "@based/editor";
import { slots, type PageEditorProps } from "./slots.js";
import type { StoreClient } from "./worker/client.js";
import { LIVE_TEXT_WAIT_MS, liveTextOn } from "./worker/protocol.js";
import { WorkerYDocStore } from "./worker/ydocStore.js";
import { createCollab, pageCollab, prefixedDocStore } from "./collab.js";
import { syncConfig } from "./shell/storage.js";
import { usePresenceMe } from "./shell/presenceMe.js";
import type { CollabBinder } from "@based/editor";

let shellClient: StoreClient | undefined;
let directory: ShellPageDirectory | undefined;
/** Etappe 3: Aufgaben, Personen, Calls, Mails, Dateien, Agenten … im @-Menü und als Erwähnung. */
let objects: ObjectDirectory | undefined;
let dropSources: (() => void) | undefined;
let meeting: WebMeetingHost | undefined;

/** Titel, Icon und Papierkorb beliebiger Seiten, wie Erwähnungen im Editor sie zeigen (Chat-Antworten). */
export const pageDirectory = (): ShellPageDirectory | undefined => directory;
/** Codex-Review F20: dieselbe Objektsuche wie im @-Menü, für den Verbinden-Dialog (Connected). */
export const objectSearch = (): ObjectDirectory | undefined => objects;
/** BSD-281: die Aufnahme-Pille in der Seitenleiste liest den Zustand der laufenden Aufnahme. */
export const meetingHost = (): WebMeetingHost | undefined => meeting;
/** BSD-225 Teil 2: Store-Client für Datenbank-Autofill (gleiches Modell wie „Ask AI“ im Editor). */
export const editorClient = (): StoreClient | undefined => shellClient;
let docStore: WorkerYDocStore | undefined;
/** ADR 0016 (E7): Echtzeit-Text des neuen Editors (Dokumente `text:<seite>`, ein Y.Text je Block). */
let textCollab: CollabBinder | undefined;

/** Der Editor-Steckplatz braucht den Store-Client (Seitensuche, Backlinks). Einmal beim Start setzen (main.tsx). */
export function connectEditor(client: StoreClient) {
  // BSD-407: Block-Editor für alle; die alten Schalter „New editor“/„Old editor“ werden einmalig entfernt.
  migrateEditorPref();
  shellClient = client;
  directory = new ShellPageDirectory(client);
  dropSources?.();
  dropSources = registerBuiltinObjectSources(client);
  objects = objectDirectory((link) => pushOpenLinks([link]));
  // Beta-Gate: ohne Host lassen sich vorhandene Meeting-Blöcke lesen, aber nicht aufnehmen (BSD-453).
  meeting = featureVisible("meetings") ? createMeetingHost(client) : undefined;
  docStore = new WorkerYDocStore(client);
  // BSD-252: Seiten mit noch nicht gepushten Änderungen erst nach dem Push mit /collab öffnen (kein Verlust).
  const tab = crypto.randomUUID();
  let repeat: ReturnType<typeof setTimeout> | undefined;
  textCollab = createCollab(prefixedDocStore(docStore, "text:"), () => syncConfig.get(), (rootID) => client.pendingLocal(rootID), textDocName, (waiting) => {
    clearTimeout(repeat);
    // Wiederholen: stößt den Sync an, sobald der Server zurück ist, und erreicht auch einen neuen Store-Tab.
    const report = (wait: number) => {
      client.liveTextWaiting(tab, waiting).catch(() => undefined);
      if (waiting) repeat = setTimeout(() => report(Math.min(wait * 2, 15_000)), wait);
    };
    report(1000);
  }, (texts, confirmed) => { client.liveTextSent(texts, confirmed).catch(() => undefined); });
  const collab = textCollab;
  client.onLiveText = (discard, at) => {
    const left = LIVE_TEXT_WAIT_MS - 1000 - (Date.now() - at);
    void collab.settle(discard || left <= 0, left);
  };
}

function useRootTheme(): "light" | "dark" {
  const read = (): "light" | "dark" => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const o = new MutationObserver(() => setTheme(read()));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => o.disconnect();
  }, []);
  return theme;
}

// BSD-101: Link auf einen Block dieser Seite (öffnet die Seite und springt hin)
const renderEquation = (p: EquationRenderProps) => <Equation expression={p.expression} displayMode={p.displayMode} />;
// BSD-407: Inline-Gleichungen im neuen Editor als KaTeX-HTML (KaTeX lädt erst bei der ersten Gleichung)
const renderEquationHTML = (tex: string, onReady: () => void): string | undefined => {
  if (!texReady()) { void loadTeX().then(onReady, () => undefined); return undefined; }
  const r = renderTeX(tex, false);
  return "html" in r ? r.html : undefined;
};

const blockLink = (pageID: string) => (blockID: string) => {
  const u = new URL(location.href);
  u.hash = routeToHash({ name: "page", id: pageID, block: blockID });
  return u.toString();
};

/** Echtzeit-Text einer Seite, `undefined` ohne. */
export function usePageCollab(pageID: string) {
  // BSD-220: Echtzeit-Text nur, wenn eingeschaltet (beim Öffnen der Seite entschieden).
  const collabOn = liveTextOn(syncConfig.get());
  // ADR 0016 (E7): der Block-Editor hat sein eigenes Dokument je Seite (Synced Blocks laufen dort über Records).
  return useMemo(() => (textCollab && collabOn ? pageCollab(textCollab, pageID, () => false) : undefined), [pageID, collabOn]);
}

export function ShellPageEditor({ store, pageID, readOnly, onOpenPage, focusBlock, embedded, comments, onComment, onOpenComments, onPeers }: PageEditorProps) {
  const theme = useRootTheme();
  const client = shellClient;
  // BSD-407 Teil 4: nur noch der Block-Editor (ADR 0016); der alte BlockNote-Editor ist entfernt.
  const Editor = BlockEditor;
  // Feste Funktionen, solange sich nichts ändert, wovon sie abhängen: Der Editor vergleicht seine props Wert für Wert
  // und zeichnet seine Blöcke nur dann alle neu, wenn sich einer ändert. Neue Funktionen bei jedem Zeichnen hießen:
  // jede Taste zeichnet jeden Block der Seite neu (gemessen 18.11., siehe `useCtx` im Editor).
  const renderDatabase = useCallback((p: DatabaseRenderProps) => {
    const View = slots.DatabaseView;
    return View ? <View store={store} blockID={p.blockID} databaseID={p.databaseID} readOnly={readOnly} onOpenPage={onOpenPage} /> : null;
  }, [store, readOnly, onOpenPage]);
  // Elija 17.11.: ein Board als Unterseite erscheint mitten in der Seite als Fläche.
  const renderBoard = useMemo(() => (client ? (p: { pageID: string; embed?: BoardEmbed }) => <EmbeddedBoard client={client} pageID={p.pageID} onOpenPage={onOpenPage} embed={p.embed} /> : undefined), [client, onOpenPage]);
  const files = assets();
  const uploadFile = useMemo(() => (files ? (f: File) => files.uploadFile(f) : undefined), [files]);
  const resolveFileUrl = useMemo(() => (files ? (u: string) => files.resolveFileUrl(u) : undefined), [files]);
  const linkToBlock = useMemo(() => blockLink(pageID), [pageID]);
  const loadSynced = useMemo(() => (client ? (source: string) => client.includeSynced(pageID, source) : undefined), [client, pageID]);
  const databases = useMemo(() => (client ? {
    list: async (q: string) => (await client.listDatabases(q)).map((d) => ({ id: d.id, title: d.title, path: d.path })),
    include: (id: string) => client.includeDatabase(pageID, id),
  } : undefined), [client, pageID]);
  const pageCollabSource = usePageCollab(pageID);
  const me = usePresenceMe(!!pageCollabSource);
  // BSD-225: „Ask AI“ über die Chat-Engine (Modell aus Einstellungen → Models; in Tests die Skript-Engine).
  // AI-Schalter (shell/ai.ts): ohne AI kein „Ask AI“ (Slash, Leertaste, Formatleiste).
  const aiOn = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const ai = useMemo(() => (client && aiOn ? editorAI((system, prompt, signal, onText) => chatWrite(client, system, prompt, signal, onText), () => chatCanWrite(client), (query) => new BrainClient(client).personal(query)) : undefined), [client, aiOn]);
  const copyPages = useMemo(() => (client ? (ids: string[]) => client.command({ op: "duplicate", ids }) : undefined), [client]);
  const hideBacklinks = store.blocks.get(pageID)?.props?.format?.hideBacklinks === true;
  const fetchLinkPreview = useMemo(() => linkPreviewFetcher(), []);
  const frames = useMemo(() => embedSource(), []);
  return (
    <div className="shell-editor">
      <Editor store={store} pageID={pageID} editable={!readOnly} onOpenPage={onOpenPage} blockLink={linkToBlock} onCopy={copyWithNote} focusBlock={focusBlock} comments={comments} onComment={onComment} onOpenComments={onOpenComments} theme={theme} renderDatabase={renderDatabase} {...(renderBoard ? { renderBoard } : {})} renderEquation={renderEquation} renderEquationHTML={renderEquationHTML}
        {...(directory ? { pages: directory } : {})} {...(objects ? { objects } : {})} {...(loadSynced ? { loadSynced } : {})} {...(meeting ? { meeting } : {})} {...(HIDDEN_BLOCKS.size ? { hiddenBlocks: HIDDEN_BLOCKS } : {})} {...(pageCollabSource ? { collab: pageCollabSource, me, onPeers } : {})} {...(copyPages ? { duplicatePages: copyPages } : {})} {...(databases ? { databases } : {})} {...(ai ? { ai } : {})} {...(fetchLinkPreview ? { fetchLinkPreview } : {})} {...(frames ? { embedSource: frames } : {})}
        {...(uploadFile && resolveFileUrl ? { uploadFile, resolveFileUrl } : {})} />
      {client && !hideBacklinks && !embedded ? <div className="shell-backlinks">
        <Backlinks client={client} pageID={pageID} onOpenPage={onOpenPage} />
        {!store.blocks.get(pageID)?.parent.startsWith("d:") &&
          <Connected key={pageID} client={client} id={pageID} postsOnly readOnly={readOnly} />}
      </div> : null}
    </div>
  );
}
