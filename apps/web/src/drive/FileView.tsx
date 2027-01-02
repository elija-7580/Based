// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive: eine geöffnete Datei. Oben der Weg zurück (Ordnerpfad), der Name und die Aktionen; darunter die Anzeige je
// Art – PDF (pdf.js, PdfView.tsx), Bild, Audio/Video, Text und Tabellen (Kern `previewFile`); alles andere bietet
// den Download an. Die Bytes kommen aus dem Dateispeicher; fehlt die Datei noch (anderes Gerät, offline), steht der
// Grund da und „Try again“.
import { decodeTextBytes, driveIndex, driveParent, drivePath, driveTrashed, formatBytes, previewKind, splitExtension, type DriveFile, type DriveSnapshot } from "@based/core";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { isWritableText } from "@based/brain/drive";
import { saveDriveText } from "./aiTools.js";
import { BasedButton, BasedInlineName, BasedIconButton, BasedToast } from "@based/ui/astryx";
import { showMenu, type MenuEntry } from "@based/ui/native";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useContext } from "react";
import { focusRenderedRoute } from "../shell/arrowNav.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { Icon } from "../icons.js";
import { fromSwift, longDate } from "../shell/format.js";
import type { StoreClient } from "../worker/client.js";
import { DriveSidebar } from "./DriveSidebar.js";
import { FilePreview, TEXT_LIMITS } from "./FilePreview.js";
import { downloadFile, loadFile, type FileBytes } from "./files.js";
import { driveKeyFree } from "./keys.js";
import { driveKind, KIND_LABEL, moveTargets, siblingFile } from "./model.js";
import type { DriveRoute } from "./route.js";
import { Connected } from "../components/Connected.js";
import { composerDraft } from "../shell/composerDraft.js";
import { confirmLeave, useDraftOwner } from "../shell/draftGuard.js";
import { sharedObjectActions } from "../shell/objects.js";
import { offerUndo } from "../shell/pageUndo.js";
import "./drive.css";

/** `base` fehlt nach einem Neustart: Der Text gilt dann als geändert. */
interface TextDraft { text: string; base?: string; file: DriveFile }
/** Mehr passt nicht verlässlich in den Tab, und jede Taste schriebe alles neu. */
const KEEP_CHARS = 500_000;
function keptText(fileID: string) {
  const kept = composerDraft("drive-text:" + fileID);
  return {
    read(): TextDraft | undefined { try { return JSON.parse(kept.read() || "null") as TextDraft | null ?? undefined; } catch { return undefined; } },
    write(d: TextDraft | undefined) { const text = d && d.text !== d.base && d.text.length <= KEEP_CHARS ? JSON.stringify({ text: d.text, file: d.file }) : ""; if (text || kept.read()) kept.write(text); },
  };
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function FileView({ client, snap, fileID, page, onNavigate, onLibrary }: { client: StoreClient; snap: DriveSnapshot | undefined; fileID: string; page?: number | undefined; onNavigate: (r: DriveRoute, opts?: { up?: boolean }) => void; onLibrary?: (() => void) | undefined }) {
  const ix = useMemo(() => (snap ? driveIndex(snap) : undefined), [snap]);
  const found = ix?.byID.get(fileID);
  const file = found?.kind === "file" ? found : undefined;
  const [data, setData] = useState<FileBytes>();
  const [attempt, setAttempt] = useState(0);
  const [renaming, setRenaming] = useState(false);
  // Spalte „Connected“: im breiten Fenster offen, schmal auf Wunsch (I)
  const [side, setSide] = useState(() => globalThis.matchMedia?.("(min-width: 1200px)").matches ?? false);
  const [note, setNote] = useState<{ id: number; text: string }>();
  const say = (text: string) => setNote((n) => ({ id: (n?.id ?? 0) + 1, text }));
  const assetID = file?.asset.id;
  // Codex-Review F18: Textdateien lassen sich hier bearbeiten (Entwurf bis „Save“, ⌘S)
  const [draft, setDraft] = useState<TextDraft>();
  const [saving, setSaving] = useState(false);
  // Endete die App mitten im Bearbeiten, geht es hier weiter; ob sich die Datei seither geändert hat, merkt das Speichern.
  useEffect(() => { setDraft(keptText(fileID).read()); }, [fileID]);
  const endEdit = () => { if (draft) keptText(draft.file.id).write(undefined); setDraft(undefined); };
  // Audit A01/A-R1: Cancel, Esc, Zurück und jede Navigation fragen denselben Besitzer (Save/Discard/Keep editing).
  const saveDraft = async (then?: (saved: DriveFile) => void): Promise<boolean> => {
    if (!draft) return true;
    if (draft.text === draft.base) { endEdit(); return true; }
    if (saving) return false;
    setSaving(true);
    try {
      const r = await saveDriveText(client, draft.file, draft.text);
      endEdit();
      say(r.copy ? `Saved as “${r.file.name}”. The file had changed.` : "Saved.");
      then?.(r.file);
      return true;
    }
    catch (e) { say(`Not saved. ${message(e)}`); return false; }
    finally { setSaving(false); }
  };
  // Eine Aktion kann dauern; wer inzwischen woanders ist, bleibt dort.
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const owner = useDraftOwner({
    label: (file ?? draft?.file)?.name ?? "This file", id: (file ?? draft?.file)?.id,
    dirty: () => !!draft && draft.text !== draft.base,
    save: () => saveDraft(),
    discard: endEdit,
  });

  useEffect(() => {
    if (!file) return;
    let alive = true;
    setData(undefined);
    void loadFile(client, file).then((r) => { if (alive) setData(r); });
    return () => { alive = false; };
    // Nur neu laden, wenn sich die Datei selbst ändert – nicht bei jedem neuen Stand (Umbenennen, Stern).
  }, [client, assetID, attempt]);

  // Tasten der Dateiansicht: Esc zurück, ← / → vorige und nächste Datei im selben Ordner, b, r, m, d, ., e.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  const more = useRef<HTMLSpanElement>(null), downloads = useRef<HTMLSpanElement>(null);
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  // This nested lazy view can finish after the shell restores focus. Give the first
  // arrow to the preview immediately, before the shell can restore a previous row.
  useLayoutEffect(() => {
    if (paneActive && file) focusRenderedRoute(document);
  }, [paneActive, file?.id]);
  useLayoutEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [paneActive]);

  if (!snap || !ix) return <div className="screen-loading" role="status" aria-label="Loading" />;
  if (!file) {
    return (
      <div className="content" data-testid="drive-screen">
        <div className="column">
          <div className="drive-empty" data-testid="drive-file-missing">
            <span className="tile"><Icon name="page" /></span>
            <h2 className="t-section">This file is gone</h2>
            <p className="t-desc">{draft && draft.text !== draft.base ? `“${draft.file.name}” was deleted while you were editing it. Your text is still here.` : "It was deleted forever, or it hasn't arrived from your other device yet."}</p>
            {draft && draft.text !== draft.base ? <BasedButton label="Save as a new file" variant="primary" busy={saving} onClick={() => void saveDraft((f) => onNavigate({ name: "drive", file: f.id }))} /> : null}
            <BasedButton label="Back to Drive" onClick={() => onNavigate({ name: "drive" }, { up: true })} />
          </div>
          <BasedToast key={note?.id} open={note !== undefined} onClose={() => setNote(undefined)} testID="drive-toast">{note?.text}</BasedToast>
        </div>
      </div>
    );
  }

  const trashed = driveTrashed(ix, file);
  const parent = driveParent(ix.byID, file);
  const path = drivePath(ix, parent);
  const back: DriveRoute = trashed ? { name: "drive", view: "trash" } : parent ? { name: "drive", folder: parent } : { name: "drive" };
  const kind = driveKind(file);
  const run = async (body: () => Promise<unknown>) => { try { await body(); } catch (e) { say(message(e)); } };
  const named = splitExtension(file.name)[1] ? file.name : file.asset.name;
  const editable = !trashed && !!data?.ok && previewKind(named, file.asset.mime) === "text" && isWritableText(named) && (file.asset.size ?? 0) <= TEXT_LIMITS.maxBytes;
  const startEdit = () => {
    if (!editable || !data?.ok) return;
    const text = decodeTextBytes(new Uint8Array(data.bytes))?.text;
    if (text === undefined) { say("This file isn't plain text, so it can't be edited here."); return; }
    setDraft({ text, base: text, file });
  };
  const save = () => void saveDraft();
  const cancelEdit = () => {
    if (!draft) return;
    void confirmLeave(owner).then((ok) => { if (ok) endEdit(); });
  };
  // Wie in der Liste: sagen, was passiert ist, und den Weg zurück anbieten (auch ⌘Z).
  const trash = () => void run(async () => {
    // Erst der Entwurf, dann der Papierkorb: „Keep editing“ lässt die Datei, wo sie ist.
    if (!(await confirmLeave(owner))) return;
    await client.drive({ op: "trash", ids: [file.id] });
    offerUndo(`“${file.name}” moved to Trash`, () => client.drive({ op: "restore", ids: [file.id] }), { redo: () => client.drive({ op: "trash", ids: [file.id] }) });
    if (alive.current) onNavigate(back, { up: true });
  });
  // Mit ungespeichertem Text ist offen, welche Fassung gemeint ist (E9-014).
  const saved = data?.ok ? data.bytes : undefined;
  const download = (at: HTMLElement) => {
    if (!draft || draft.text === draft.base) return void run(() => downloadFile(client, file, saved));
    showMenu([
      { label: "Your text, not saved yet", icon: "edit", run: () => void run(() => downloadFile(client, draft.file, new TextEncoder().encode(draft.text).buffer)) },
      { label: "The saved file", icon: "page", run: () => void run(() => downloadFile(client, file, saved)) },
    ], at, { label: "Download" });
  };
  const moveTo = (to: string | undefined, label: string) => void run(async () => {
    const n = await client.drive<number>({ op: "move", ids: [file.id], ...(to ? { folderID: to } : {}) });
    if (n > 0) offerUndo(`Moved to ${to ? `“${label}”` : "My Drive"}`, () => client.drive({ op: "move", ids: [file.id], ...(parent ? { folderID: parent } : {}) }), { redo: () => client.drive({ op: "move", ids: [file.id], ...(to ? { folderID: to } : {}) }) });
  });
  const menu = (at: HTMLElement) => {
    const entries: MenuEntry[] = trashed
      ? [{ label: "Restore", icon: "restore", run: () => void run(() => client.drive({ op: "restore", ids: [file.id] })) }]
      : [
          { label: "Rename…", icon: "edit", run: () => setRenaming(true) },
          { label: "Move to…", icon: "move", run: () => showMenu(moveTargets(snap, [file.id], ix).map((t) => ({ label: t.label, icon: t.id ? "folder" : "drive", ...(t.path ? { hint: t.path } : {}), run: () => moveTo(t.id, t.label) })), at, { label: "Move to" }) },
          { label: file.starred ? "Remove star" : "Star", icon: "star", run: () => void run(() => client.drive({ op: "star", ids: [file.id], on: !file.starred })) },
          ...sharedObjectActions({ type: "file", id: file.id }, at).map((a): MenuEntry => ({ label: a.label, ...(a.icon ? { icon: a.icon } : {}), run: a.run })),
          { separator: true },
          { label: "Move to Trash", icon: "trash", danger: true, run: () => trash() },
        ];
    showMenu(entries, at, { label: file.name });
  };

  const moveMenu = (at: HTMLElement) => showMenu(moveTargets(snap, [file.id], ix).map((t) => ({ label: t.label, icon: t.id ? "folder" : "drive", ...(t.path ? { hint: t.path } : {}), run: () => moveTo(t.id, t.label) })), at, { label: "Move to" });
  keys.current = (e) => {
    if (!driveKeyFree(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    const anchor = more.current?.querySelector<HTMLElement>("button") ?? more.current;
    const sibling = (d: 1 | -1) => {
      if ((e.target as Element | null)?.closest?.(".drive-file-media")) return;
      const next = siblingFile(ix, file, d);
      if (next) { done(); onNavigate({ name: "drive", file: next.id }); }
    };
    if (e.repeat && !e.key.startsWith("Arrow")) return;
    if (draft) return; // beim Bearbeiten gehören die Tasten dem Textfeld
    if (e.key === "Enter" && editable && !(e.target as Element | null)?.closest?.("button, a")) { done(); startEdit(); return; }
    switch (e.key) {
      case "Escape": case "h": done(); onNavigate(back, { up: true }); return;
      case "ArrowRight": sibling(1); return;
      case "ArrowLeft": sibling(-1); return;
      case "d": done(); void run(() => downloadFile(client, file, data?.ok ? data.bytes : undefined)); return;
      case "l": done(); setSide((v) => !v); return;
      case ACTION_KEYS.more: if (anchor) { done(); menu(anchor); } return;
    }
    if (trashed) { if (e.key === "r") { done(); void run(() => client.drive({ op: "restore", ids: [file.id] })); } return; }
    switch (e.key) {
      case ACTION_KEYS.edit: done(); setRenaming(true); return;
      case "b": done(); void run(() => client.drive({ op: "star", ids: [file.id], on: !file.starred })); return;
      case "m": if (anchor) { done(); moveMenu(anchor); } return;
      case "Delete": case "Backspace": done(); trash(); return;
    }
  };

  return (
    <div className="drive-file" data-testid="drive-file" data-kind={kind}>
      <DriveSidebar snap={snap} route={{ name: "drive", file: file.id }} at={trashed ? undefined : parent} onNavigate={onNavigate} onLibrary={onLibrary} />
      <header className="drive-file-head">
        <BasedIconButton label={trashed ? "Back to Trash" : path.length ? `Back to ${path[path.length - 1]!.name}` : "Back to Drive"} tooltip="Back" icon={<Icon name="back" />} onClick={() => onNavigate(back, { up: true })} testID="drive-file-back" />
        <div className="drive-file-title">
          {renaming ? <BasedInlineName label="File name" value={file.name} select={splitExtension(file.name)[0].length} testID="drive-name"
            onClose={() => setRenaming(false)} onSave={(name) => client.drive({ op: "rename", id: file.id, name })} />
            : <h1 className="t-heading" title={file.name} data-route-focus="" tabIndex={-1}>{file.name}</h1>}
          <p className="t-meta" data-testid="drive-file-meta" title={`${KIND_LABEL[kind]}, added ${longDate(fromSwift(file.createdAt))}`}>
            {[trashed ? "In Trash" : ["My Drive", ...path.map((f) => f.name)].join(" / "), typeof file.asset.size === "number" ? formatBytes(file.asset.size) : ""].filter(Boolean).join(" · ")}
          </p>
        </div>
        {draft ? <>
          <BasedButton label="Cancel" variant="ghost" keys="Escape" onClick={cancelEdit} disabled={saving} />
          <BasedButton label="Save" variant="primary" keys="Mod+S" busy={saving} onClick={save} />
        </> : editable ? <BasedButton label="Edit" keys="Enter" icon={<Icon name="edit" size={16} />} onClick={startEdit} /> : null}
        <BasedButton label={side ? "Hide connected" : "Connected"} variant="ghost" keys="L" icon={<Icon name="link" size={16} />} onClick={() => setSide((v) => !v)} />
        <span ref={downloads}><BasedButton label="Download" icon={<Icon name="download" size={16} />} onClick={() => { if (downloads.current) download(downloads.current); }} /></span>
        <span ref={more} className="drive-file-more"><BasedIconButton label={`Actions for ${file.name}`} tooltip="More" keys={ACTION_KEYS.more} icon={<Icon name="more" />} onClick={menu} /></span>
      </header>
      <div className="drive-file-main">
      <div className="drive-file-body">
        {draft ? (
          // Der eigene Text bleibt da, auch wenn die Datei inzwischen eine andere ist oder hier noch fehlt (E9-013).
          <div className="drive-file-text drive-file-edit" data-testid="drive-text-editor">
            {draft.file.asset.id !== file.asset.id ? <p className="t-desc" role="status" data-testid="drive-file-newer">This file changed somewhere else while you were editing. Saving keeps both: your text becomes a file of its own.</p> : null}
            <textarea value={draft.text} aria-label={`Edit ${file.name}`} spellCheck={false} autoFocus disabled={saving}
              onChange={(e) => { const next = { ...draft, text: e.target.value }; setDraft(next); keptText(draft.file.id).write(next); }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && (e.key === "s" || e.key === "Enter")) { e.preventDefault(); e.stopPropagation(); save(); }
                else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
              }} />
          </div>
        ) : !data ? (
          <p className="t-desc drive-file-note" role="status" data-testid="drive-file-loading">Loading file…</p>
        ) : !data.ok ? (
          <div className="drive-empty" data-testid="drive-file-unavailable">
            <span className="tile"><Icon name="sync" /></span>
            <h2 className="t-section">This file isn't on this device yet</h2>
            <p className="t-desc">{data.message}</p>
            <BasedButton label="Try again" onClick={() => setAttempt((n) => n + 1)} />
          </div>
        ) : (
          <FilePreview file={{ name: file.name, named, mime: file.asset.mime }} bytes={data.bytes} page={page} onDownload={() => void run(() => downloadFile(client, file, data.bytes))} />
        )}
      </div>
      {/* Codex-Review F20: auch eine Datei hat „Connected“ (Aufgaben, Projekte, Personen, Calls) – als Spalte rechts, I */}
      {side ? <aside className="drive-file-side" aria-label="Connected"><Connected client={client} id={file.id} title={file.name} readOnly={trashed} /></aside> : null}
      </div>
      <BasedToast key={note?.id} open={note !== undefined} onClose={() => setNote(undefined)} testID="drive-toast">{note?.text}</BasedToast>
    </div>
  );
}
