// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Der Block-Editor im PageEditor-Steckplatz (Anschluss und Verzeichnisse: editorSlot.tsx). Eigener Teil, damit
// @based/editor, Yjs und die Verbindung für Echtzeit-Text nicht zum Startskript gehören.
import { guestIDFromSearch } from "./shell/guest.js";
import { copyWithNote } from "./components/CopyNote.js";
import { aiSetting } from "./shell/ai.js";
import { routeToHash } from "./shell/router.js";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BlockEditor, textDocName, type BoardEmbed, type CollabBinder, type DatabaseRenderProps, type EquationRenderProps } from "@based/editor";
import { assets } from "./assetBridge.js";
import { EmbeddedBoard } from "./components/Embedded.js";
import { Connected } from "./components/Connected.js";
import { Backlinks } from "./components/Backlinks.js";
import { Equation, renderTeX, texReady, whenTeX } from "./equation.js";
import { hiddenBlockTypes } from "./shell/beta.js";
import { BrainClient } from "./brain/client.js";
import { chatCanWrite, chatWrite } from "./chat/load.js";
import { useAskChat } from "./chat/askMarked.js";
import { editorAI } from "./editorAI.js";
import { editorClient, meetingHost, objectSearch, pageDirectory } from "./editorSlot.js";
import { embedSource } from "./embedSource.js";
import { linkPreviewFetcher } from "./linkPreview.js";
import { slots, type PageEditorProps } from "./slots.js";
import { useHandwriting } from "./chat/handwriting.js";
import { offerUndo } from "./shell/pageUndo.js";
import { penInk } from "./shell/penInk.js";
import { penWriting } from "./shell/penWriting.js";
import type { StoreClient } from "./worker/client.js";
import { LIVE_TEXT_WAIT_MS, liveTextOn } from "./worker/protocol.js";
import { WorkerYDocStore } from "./worker/ydocStore.js";
import { createCollab, otherWindows, pageCollab, prefixedDocStore } from "./collab.js";
import { syncConfig } from "./shell/storage.js";
import { usePresenceMe } from "./shell/presenceMe.js";

const HIDDEN_BLOCKS = hiddenBlockTypes();

/** ADR 0016 (E7): Echtzeit-Text des neuen Editors (Dokumente `text:<seite>`, ein Y.Text je Block). */
let textCollab: CollabBinder | undefined;

/** Echtzeit-Text an den Store-Client hängen. Einmal, bevor der erste Editor zeichnet (pageParts.ts). */
export function connectLiveText(client: StoreClient) {
  const docStore = new WorkerYDocStore(client);
  // BSD-252: Seiten mit noch nicht gepushten Änderungen erst nach dem Push mit /collab öffnen (kein Verlust).
  const tab = crypto.randomUUID();
  let repeat: ReturnType<typeof setTimeout> | undefined;
  textCollab = createCollab(prefixedDocStore(docStore, "text:"), () => syncConfig.get(), (rootID) => client.pendingLocal(rootID), textDocName, (waiting) => {
    clearTimeout(repeat);
    if (waiting) client.onLiveTextLost?.();
    // Wiederholen: stößt den Sync an, sobald der Server zurück ist, und erreicht auch einen neuen Store-Tab.
    const report = (wait: number) => {
      client.liveTextWaiting(tab, waiting).catch(() => undefined);
      if (waiting) repeat = setTimeout(() => report(Math.min(wait * 2, 15_000)), wait);
    };
    report(1000);
  }, (texts, confirmed) => { client.liveTextSent(texts, confirmed).catch(() => undefined); }, otherWindows(guestIDFromSearch(location.search)));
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
  if (!texReady()) { whenTeX(onReady); return undefined; }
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
  const client = editorClient();
  const directory = pageDirectory();
  const objects = objectSearch();
  const meeting = meetingHost();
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
  const keepOpen = useMemo(() => (client ? () => client.holdPage(pageID) : undefined), [client, pageID]);
  const linkToBlock = useMemo(() => blockLink(pageID), [pageID]);
  const loadSynced = useMemo(() => (client ? (source: string) => client.includeSynced(pageID, source, store) : undefined), [client, pageID, store]);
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
  const marked = useAskChat(pageID, client, aiOn);
  const reader = useHandwriting(client);
  const penOn = useSyncExternalStore(penWriting.subscribe, penWriting.get);
  const pen = useMemo(() => (client && reader && penOn ? {
    reader, ink: penInk(pageID),
    // Ohne AI gilt keine Zustimmung mehr, auch nicht für ein Bild, das gerade unterwegs ist.
    approved: (id: string) => aiSetting.get() && penWriting.approved(id), approve: penWriting.approve,
    watch: (changed: () => void) => { const off = [penWriting.subscribe(changed), aiSetting.subscribe(changed)]; return () => { for (const f of off) f(); }; },
    writable: () => client.getState().status.state !== "readonly",
    discarded: (undo: () => void, valid: () => boolean) => void offerUndo("Handwriting discarded", async () => undo(), { valid }),
  } : undefined), [client, reader, penOn, pageID]);
  const copyPages = useMemo(() => (client ? (ids: string[]) => client.command({ op: "duplicate", ids }) : undefined), [client]);
  const hideBacklinks = store.blocks.get(pageID)?.props?.format?.hideBacklinks === true;
  const fetchLinkPreview = useMemo(() => linkPreviewFetcher(), []);
  const frames = useMemo(() => embedSource(), []);
  return (
    <div className="shell-editor" data-asked={marked?.asked || undefined}>
      <Editor store={store} pageID={pageID} editable={!readOnly} onOpenPage={onOpenPage} blockLink={linkToBlock} onCopy={copyWithNote} focusBlock={focusBlock} comments={comments} onComment={onComment} onOpenComments={onOpenComments} theme={theme} renderDatabase={renderDatabase} {...(renderBoard ? { renderBoard } : {})} renderEquation={renderEquation} renderEquationHTML={renderEquationHTML}
        {...(directory ? { pages: directory } : {})} {...(objects ? { objects } : {})} {...(loadSynced ? { loadSynced } : {})} {...(meeting ? { meeting } : {})} {...(HIDDEN_BLOCKS.size ? { hiddenBlocks: HIDDEN_BLOCKS } : {})} {...(pageCollabSource ? { collab: pageCollabSource, me, onPeers } : {})} {...(copyPages ? { duplicatePages: copyPages } : {})} {...(databases ? { databases } : {})} {...(ai ? { ai } : {})} {...(pen ? { pen } : {})} {...(marked ? { onPickText: marked.onPickText, onAskChat: marked.onAskChat } : {})} {...(fetchLinkPreview ? { fetchLinkPreview } : {})} {...(frames ? { embedSource: frames } : {})}
        {...(uploadFile && resolveFileUrl ? { uploadFile, resolveFileUrl } : {})} {...(keepOpen ? { keepOpen } : {})} />
      {client && !hideBacklinks && !embedded ? <div className="shell-backlinks">
        <Backlinks client={client} pageID={pageID} onOpenPage={onOpenPage} />
        {!store.blocks.get(pageID)?.parent.startsWith("d:") &&
          <Connected key={pageID} client={client} id={pageID} postsOnly readOnly={readOnly} />}
      </div> : null}
    </div>
  );
}
