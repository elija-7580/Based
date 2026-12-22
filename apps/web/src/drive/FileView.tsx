// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive: eine geöffnete Datei. Oben der Weg zurück (Ordnerpfad), der Name und die Aktionen; darunter die Anzeige je
// Art – PDF (pdf.js, PdfView.tsx), Bild, Audio/Video, Text und Tabellen (Kern `previewFile`); alles andere bietet
// den Download an. Die Bytes kommen aus dem Dateispeicher; fehlt die Datei noch (anderes Gerät, offline), steht der
// Grund da und „Try again“.
import { decodeTextBytes, driveIndex, driveParent, drivePath, driveTrashed, formatBytes, previewFile, previewKind, splitExtension, type DriveFile, type DriveSnapshot, type FilePreview } from "@based/core";
import { isWritableText } from "@based/brain/drive";
import { saveDriveText } from "./aiTools.js";
import { BasedButton, BasedDialog, BasedField, BasedIconButton, BasedMediaPlayer, BasedToast } from "@based/ui/astryx";
import { showMenu, type MenuEntry } from "@based/ui/native";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useContext } from "react";
import { focusRenderedRoute } from "../shell/arrowNav.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { Icon } from "../icons.js";
import { fromSwift, longDate } from "../shell/format.js";
import type { StoreClient } from "../worker/client.js";
import { DriveSidebar } from "./DriveSidebar.js";
import { downloadFile, loadFile, sniffedBlob, type FileBytes } from "./files.js";
import { driveKeyFree } from "./keys.js";
import { driveKind, KIND_LABEL, moveTargets, siblingFile } from "./model.js";
import type { DriveRoute } from "./route.js";
import { Connected } from "../components/Connected.js";
import { confirmLeave, useDraftOwner } from "../shell/draftGuard.js";
import { sharedObjectActions } from "../shell/objects.js";
import { offerUndo } from "../shell/pageUndo.js";
import "./drive.css";

const PdfView = lazy(() => import("./PdfView.js").then((m) => ({ default: m.PdfView })));

/** Text und Tabellen: so viel wird höchstens gelesen und gezeigt. */
const TEXT_LIMITS = { maxBytes: 2 * 1024 * 1024, maxRows: 2000, maxColumns: 60 };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function FileView({ client, snap, fileID, page, onNavigate, onLibrary }: { client: StoreClient; snap: DriveSnapshot | undefined; fileID: string; page?: number | undefined; onNavigate: (r: DriveRoute) => void; onLibrary?: (() => void) | undefined }) {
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
  const [draft, setDraft] = useState<{ text: string; base: string }>();
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(undefined); }, [fileID]);
  // Audit A01/A-R1: Cancel, Esc, Zurück und jede Navigation fragen denselben Besitzer (Save/Discard/Keep editing).
  const saveDraft = async (): Promise<boolean> => {
    if (!draft || !file) return true;
    if (draft.text === draft.base) { setDraft(undefined); return true; }
    if (saving) return false;
    setSaving(true);
    try { await saveDriveText(client, file, draft.text); setDraft(undefined); say("Saved."); return true; }
    catch (e) { say(`Not saved. ${message(e)}`); return false; }
    finally { setSaving(false); }
  };
  const owner = useDraftOwner({
    label: file?.name ?? "This file",
    dirty: () => !!draft && draft.text !== draft.base,
    save: saveDraft,
    discard: () => setDraft(undefined),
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
  const more = useRef<HTMLSpanElement>(null);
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
            <p className="t-desc">It was deleted forever, or it hasn't arrived from your other device yet.</p>
            <BasedButton label="Back to Drive" onClick={() => onNavigate({ name: "drive" })} />
          </div>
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
    setDraft({ text, base: text });
  };
  const save = () => void saveDraft();
  const cancelEdit = () => {
    if (!draft) return;
    void confirmLeave(owner).then((ok) => { if (ok) setDraft(undefined); });
  };
  // Wie in der Liste: sagen, was passiert ist, und den Weg zurück anbieten (auch ⌘Z).
  const trash = () => void run(async () => {
    await client.drive({ op: "trash", ids: [file.id] });
    offerUndo(`“${file.name}” moved to Trash`, () => client.drive({ op: "restore", ids: [file.id] }));
    onNavigate(back);
  });
  const moveTo = (to: string | undefined, label: string) => void run(async () => {
    const n = await client.drive<number>({ op: "move", ids: [file.id], ...(to ? { folderID: to } : {}) });
    if (n > 0) offerUndo(`Moved to ${to ? `“${label}”` : "My Drive"}`, () => client.drive({ op: "move", ids: [file.id], ...(parent ? { folderID: parent } : {}) }));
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
      case "Escape": case "h": done(); onNavigate(back); return;
      case "ArrowRight": sibling(1); return;
      case "ArrowLeft": sibling(-1); return;
      case "d": done(); void run(() => downloadFile(client, file, data?.ok ? data.bytes : undefined)); return;
      case "i": done(); setSide((v) => !v); return;
      case ".": if (anchor) { done(); menu(anchor); } return;
    }
    if (trashed) { if (e.key === "r") { done(); void run(() => client.drive({ op: "restore", ids: [file.id] })); } return; }
    switch (e.key) {
      case "r": case "F2": done(); setRenaming(true); return;
      case "b": done(); void run(() => client.drive({ op: "star", ids: [file.id], on: !file.starred })); return;
      case "m": if (anchor) { done(); moveMenu(anchor); } return;
      case "e": case "Delete": case "Backspace": done(); trash(); return;
    }
  };

  return (
    <div className="drive-file" data-testid="drive-file" data-kind={kind}>
      <DriveSidebar snap={snap} route={{ name: "drive", file: file.id }} at={trashed ? undefined : parent} onNavigate={onNavigate} onLibrary={onLibrary} />
      <header className="drive-file-head">
        <BasedIconButton label={trashed ? "Back to Trash" : path.length ? `Back to ${path[path.length - 1]!.name}` : "Back to Drive"} tooltip="Back" icon={<Icon name="back" />} onClick={() => onNavigate(back)} testID="drive-file-back" />
        <div className="drive-file-title">
          <h1 className="t-heading" title={file.name} data-route-focus="" tabIndex={-1}>{file.name}</h1>
          <p className="t-meta" data-testid="drive-file-meta">
            {[trashed ? "In Trash" : ["My Drive", ...path.map((f) => f.name)].join(" / "), KIND_LABEL[kind], typeof file.asset.size === "number" ? formatBytes(file.asset.size) : "", `Added ${longDate(fromSwift(file.createdAt))}`].filter(Boolean).join(" · ")}
          </p>
        </div>
        {draft ? <>
          <BasedButton label="Cancel" variant="ghost" keys="Escape" onClick={cancelEdit} disabled={saving} />
          <BasedButton label="Save" variant="primary" keys="Mod+S" busy={saving} onClick={save} />
        </> : editable ? <BasedButton label="Edit" keys="Enter" icon={<Icon name="edit" size={16} />} onClick={startEdit} /> : null}
        <BasedButton label={side ? "Hide connected" : "Connected"} variant="ghost" keys="I" icon={<Icon name="link" size={16} />} onClick={() => setSide((v) => !v)} />
        <BasedButton label="Download" icon={<Icon name="download" size={16} />} onClick={() => void run(() => downloadFile(client, file, data?.ok ? data.bytes : undefined))} />
        <span ref={more} className="drive-file-more"><BasedIconButton label={`Actions for ${file.name}`} tooltip="More" icon={<Icon name="more" />} onClick={menu} /></span>
      </header>
      <div className="drive-file-main">
      <div className="drive-file-body">
        {!data ? (
          <p className="t-desc drive-file-note" role="status" data-testid="drive-file-loading">Loading file…</p>
        ) : !data.ok ? (
          <div className="drive-empty" data-testid="drive-file-unavailable">
            <span className="tile"><Icon name="sync" /></span>
            <h2 className="t-section">This file isn't on this device yet</h2>
            <p className="t-desc">{data.message}</p>
            <BasedButton label="Try again" onClick={() => setAttempt((n) => n + 1)} />
          </div>
        ) : (
          draft ? (
            <div className="drive-file-text drive-file-edit" data-testid="drive-text-editor">
              <textarea value={draft.text} aria-label={`Edit ${file.name}`} spellCheck={false} autoFocus disabled={saving}
                onChange={(e) => setDraft({ text: e.target.value, base: draft.base })}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && (e.key === "s" || e.key === "Enter")) { e.preventDefault(); e.stopPropagation(); save(); }
                  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
                }} />
            </div>
          ) : <Viewer file={file} bytes={data.bytes} page={page} onDownload={() => void run(() => downloadFile(client, file, data.bytes))} />
        )}
      </div>
      {/* Codex-Review F20: auch eine Datei hat „Connected“ (Aufgaben, Projekte, Personen, Calls) – als Spalte rechts, I */}
      {side ? <aside className="drive-file-side" aria-label="Connected"><Connected client={client} id={file.id} title={file.name} readOnly={trashed} /></aside> : null}
      </div>
      {renaming ? <RenameDialog name={file.name} onClose={() => setRenaming(false)} onSubmit={(name) => client.drive({ op: "rename", id: file.id, name })} /> : null}
      <BasedToast key={note?.id} open={note !== undefined} onClose={() => setNote(undefined)} testID="drive-toast">{note?.text}</BasedToast>
    </div>
  );
}

function Viewer({ file, bytes, page, onDownload }: { file: DriveFile; bytes: ArrayBuffer; page?: number | undefined; onDownload: () => void }) {
  // Die Anzeige richtet sich nach dem Namen beim Hochladen (die Bytes ändern sich durch Umbenennen nicht).
  const named = splitExtension(file.name)[1] ? file.name : file.asset.name;
  const kind = previewKind(named, file.asset.mime);
  const preview: FilePreview = useMemo(
    () => (kind === "text" || kind === "csv" ? previewFile({ name: named, ...(file.asset.mime ? { mime: file.asset.mime } : {}), bytes: new Uint8Array(bytes) }, TEXT_LIMITS) : { kind }),
    [kind, named, file.asset.mime, bytes],
  );
  const url = useBlobURL(preview.kind === "image" || preview.kind === "audio" || preview.kind === "video" ? bytes : undefined);

  if (preview.kind === "pdf") {
    return (
      <Suspense fallback={<p className="t-desc drive-file-note" role="status">Loading PDF…</p>}>
        <PdfView bytes={bytes} name={file.name} startPage={page} />
      </Suspense>
    );
  }
  if (preview.kind === "image") return url ? <div className="drive-file-image" data-testid="drive-image"><img src={url} alt={file.name} draggable={false} /></div> : null;
  if (preview.kind === "audio" || preview.kind === "video") return url ? <div className="drive-file-media" data-kind={preview.kind}><BasedMediaPlayer src={url} kind={preview.kind} label={file.name} testID="drive-media" /></div> : null;
  if (preview.kind === "text") {
    return (
      <div className="drive-file-text" data-testid="drive-text" tabIndex={0} aria-label={`${file.name}, text`}>
        {preview.text ? <pre>{preview.text}</pre> : <p className="t-desc">This file is empty.</p>}
        {preview.truncated ? <p className="t-desc">This is the beginning of the file. Download it to see everything.</p> : null}
      </div>
    );
  }
  if (preview.kind === "csv") {
    return (
      <div className="drive-file-text" data-testid="drive-csv" tabIndex={0} aria-label={`${file.name}, table`}>
        <table className="team-table drive-file-table">
          <thead><tr>{preview.header.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
          <tbody>{preview.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table>
        {preview.truncated ? <p className="t-desc">This is the beginning of the table. Download the file to see everything.</p> : null}
      </div>
    );
  }
  return (
    <div className="drive-empty" data-testid="drive-no-preview">
      <span className="tile"><Icon name="page" /></span>
      <h2 className="t-section">No preview available</h2>
      <p className="t-desc">Based can't show this kind of file yet. Download it to open it in another app.</p>
      <BasedButton label="Download" icon={<Icon name="download" size={16} />} onClick={onDownload} />
    </div>
  );
}

/** Blob-URL für die Lebensdauer der Anzeige. */
function useBlobURL(bytes: ArrayBuffer | undefined): string | undefined {
  const [url, setURL] = useState<string>();
  useEffect(() => {
    if (!bytes) { setURL(undefined); return; }
    const u = URL.createObjectURL(sniffedBlob(bytes));
    setURL(u);
    return () => URL.revokeObjectURL(u);
  }, [bytes]);
  return url;
}

function RenameDialog({ name: initial, onClose, onSubmit }: { name: string; onClose: () => void; onSubmit: (name: string) => Promise<unknown> }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.setSelectionRange(0, splitExtension(initial)[0].length); }, [initial]);
  const submit = async () => {
    if (busy) return;
    if (!name.trim()) { setError("Give it a name."); return; }
    setBusy(true);
    try { await onSubmit(name); onClose(); } catch (e) { setError(message(e)); setBusy(false); }
  };
  return (
    <BasedDialog open onClose={onClose} title="Rename file" form busy={busy} testID="drive-name-dialog"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} /><BasedButton label="Rename" variant="primary" busy={busy} onClick={() => void submit()} /></>}>
      <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} onEnter={() => void submit()} inputRef={input} autoFocus {...(error ? { error } : {})} />
    </BasedDialog>
  );
}
