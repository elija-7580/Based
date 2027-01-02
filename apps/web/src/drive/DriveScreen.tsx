// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Drive“ (Elija 11.12.2026, Vorbild Macro: ein Dateibereich für Dokumente und PDFs neben den Notizen).
// Eine Liste mit Ordnern und Dateien; Reiter My Drive, Recent, Starred, Trash; Hochladen über „New“ oder durch
// Ablegen; Verschieben durch Ziehen auf einen Ordner oder „Move to…“; ein Klick öffnet die Datei in der Ansicht
// (FileView.tsx). Alles liegt als Records im Workspace (synct wie Seiten), die Bytes im Dateispeicher des Syncs –
// demselben wie für Bilder und Anhänge in Seiten. Gerechnet wird in ./model.ts und @based/core; eigener Code.
import { LibraryTabs } from "../components/LibraryTabs.js";
import { EmptyDesk } from "../screens/Desk.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useRowWindow } from "../shell/rowWindow.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { DEFAULT_MAX_ASSET_BYTES, driveIndex, driveParent, drivePath, driveTrashed, formatBytes, splitExtension, type DriveItem, type DriveSnapshot } from "@based/core";
import { BasedButton, BasedConfirm, BasedInlineName, BasedEmpty, BasedToolbar, BasedField, BasedIconButton, BasedPicker, BasedToast } from "@based/ui/astryx";
import { showMenu, type MenuEntry } from "@based/ui/native";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type MouseEvent, useContext } from "react";
import { part } from "../shell/part.js";
import { flushSync } from "react-dom";
import { useListPreference } from "../shell/batchSelection.js";
import { ActivePane, useAreaSidebarShown } from "../shell/areaSidebar.js";
import { mcpRuntime } from "../chat/mcp.js";
import { aiSetting } from "../shell/ai.js";
import { Icon } from "../icons.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { fromSwift, relative } from "../shell/format.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { fileText } from "./contentIndex.js";
import { CONTENT_QUERY_MIN, contentHits, contentSummary, type ContentHit } from "./contentSearch.js";
import { DriveSources, type DrivePanel } from "./DriveSources.js";
import { isGuest } from "../shell/guest.js";
import { StoragePicker, DriveSidebar } from "./DriveSidebar.js";
import { downloadFile } from "./files.js";
import { driveKeyFree } from "./keys.js";
import { idleFocus } from "../shell/idleFocus.js";
import { countLabel, defaultOrder, type DriveOrder, driveKind, driveListing, KIND_FILTERS, KIND_LABEL, kindIcon, moveTargets, rangeSelect, SORTS, uploadSummary, type DriveRow, type DriveSort, type DriveTab, type DriveView } from "./model.js";
import type { Navigate, Route } from "../shell/router.js";
import { driveRouteToHash, type DriveRoute } from "./route.js";
import "./drive.css";
import { useCreateIntent } from "../shell/createIntent.js";
import { showMessage } from "../shell/prompts.js";
import { offerUndo } from "../shell/pageUndo.js";
import { sharedObjectActions } from "../shell/objects.js";

const CloudBrowser = part(() => import("./CloudBrowser.js").then((m) => m.CloudBrowser));
const FileView = part(() => import("./FileView.js").then((m) => m.FileView));

const DRAG_TYPE = "application/x-based-drive";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes("Files");
const hasItems = (e: DragEvent) => [...e.dataTransfer.types].includes(DRAG_TYPE);

type Editing = { kind: "folder" } | { kind: "rename"; item: DriveItem };
/** So viele Seiten einer Datei stehen gleich da, der Rest auf Wunsch. */
const HIT_PAGES = 3;
interface Toast { id: number; text: string; undo?: () => void }

/**
 * Doppelklick auf eine Zeile: der erste Klick öffnet sie schon, der zweite träfe die Seite dahinter und markierte dort
 * Text (oft die ganze Vorschau). Für die Dauer eines Doppelklicks beginnt er darum keine Markierung.
 */
function dropSecondClick() {
  const off = () => window.removeEventListener("mousedown", on, true);
  const on = (e: globalThis.MouseEvent) => { if (e.detail > 1) e.preventDefault(); off(); };
  window.addEventListener("mousedown", on, true);
  setTimeout(off, 600);
}

export function DriveScreen({ client, state, route, onNavigate, onConnectGoogle, onLibrary }: { client: StoreClient; state: ShellState; route: DriveRoute; onNavigate: Navigate; onConnectGoogle?: (() => void) | undefined; onLibrary?: (() => void) | undefined }) {
  const google = useGoogleDrive(client, onConnectGoogle);
  const snap = state.drive;
  const loadError = useSnapshot(client, "drive", state.ready && !snap);

  if (route.source) return <Suspense fallback={<div className="screen-loading" role="status" aria-label="Loading storage" />}>
    <CloudBrowser key={route.source} client={client} state={state} route={route} source={route.source} onNavigate={onNavigate} google={google} onLibrary={onLibrary} />
  </Suspense>;
  if (loadError) return loadError;
  if (route.file) {
    return (
      <Suspense fallback={<div className="screen-loading" role="status" aria-label="Loading" />}>
        <FileView key={route.file} client={client} snap={snap} fileID={route.file} page={route.page} onNavigate={onNavigate} onLibrary={onLibrary} />
      </Suspense>
    );
  }
  return <DriveList client={client} snap={snap} route={route} onNavigate={onNavigate} google={google} onLibrary={onLibrary} />;
}

/** Google Drive aus dem Marktplatz: verbunden? (nur mit AI, die Dateien dort bearbeitet die KI über Googles MCP-Server) */
function useGoogleDrive(client: StoreClient, onOpen: (() => void) | undefined): { connected: boolean; onOpen: () => void } | undefined {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const rt = mcpRuntime(client);
  const mcp = useSyncExternalStore(rt.subscribe, rt.getState);
  if (!ai || !onOpen) return undefined;
  return { connected: mcp.connections.some((c) => c.data.catalogID === "google-drive"), onOpen };
}

function DriveList({ client, snap, route, onNavigate, google, onLibrary }: { client: StoreClient; snap: DriveSnapshot | undefined; route: DriveRoute; onNavigate: (r: Route) => void; google?: ReturnType<typeof useGoogleDrive>; onLibrary?: (() => void) | undefined }) {
  const phone = useIsPhone();
  const sideShown = useAreaSidebarShown();
  const tab: DriveTab = route.folder ? "drive" : (route.view ?? "drive");
  // Suche und Typ bleiben stehen, wenn man eine Datei öffnet und zurückkommt.
  const [query, setQuery] = useListPreference("drive.search");
  const [sources, setSources] = useState<DrivePanel>();
  const [keptKind, setKind] = useListPreference("drive.kind", "all");
  const kind = KIND_FILTERS.find((k) => k.id === keptKind)?.id ?? "all";
  // Je Reiter eine eigene Wahl: „Recent“ und „Trash“ beginnen mit dem Neuesten.
  const [sorts, setSorts] = useState<Partial<Record<DriveTab, DriveOrder>>>({});
  const sort = sorts[tab] ?? defaultOrder(tab);
  const setSort = (next: DriveOrder) => setSorts((all) => ({ ...all, [tab]: next }));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | undefined>(undefined);
  const [editing, setEditing] = useState<Editing>();
  const newFolder = editing?.kind === "folder";
  // „Empty Trash“ merkt sich die Kennungen beim Öffnen der Frage: gelöscht wird, was sie genannt hat, nicht was später dazukam.
  const [confirm, setConfirm] = useState<{ ids: string[]; all?: boolean }>();
  const [toast, setToast] = useState<Toast>();
  const [busy, setBusy] = useState<string>();
  const [dropping, setDropping] = useState(false);
  const [dropTarget, setDropTarget] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const root = useRef<HTMLDivElement>(null);

  // Ordner- oder Reiterwechsel: Suche und Auswahl gehören zum alten Ort. Zurück aus einer Datei ist derselbe Ort.
  const place = route.folder ?? tab;
  const [at, setAt] = useListPreference("drive.place");
  useEffect(() => { if (at !== place) { setQuery(""); setAt(place); } setSelected(new Set()); anchor.current = undefined; }, [place]);

  const view: DriveView = useMemo(() => ({ tab, query, kind, sort: sort.by, desc: sort.desc, ...(route.folder ? { folderID: route.folder } : {}) }), [tab, route.folder, query, kind, sort.by, sort.desc]);
  const ix = useMemo(() => (snap ? driveIndex(snap) : undefined), [snap]);
  const listing = useMemo(() => (snap && ix ? driveListing(snap, view, ix) : undefined), [snap, ix, view]);
  const rows = listing?.rows ?? [];
  const order = useMemo(() => rows.map((r) => r.item.id), [rows]);
  // Was es nicht mehr gibt (gelöscht, anderer Ordner), fällt aus der Auswahl.
  const picked = useMemo(() => order.filter((id) => selected.has(id)), [order, selected]);
  // Nur die Zeilen im Fenster stehen im DOM (shell/rowWindow.ts); die benutzte Zeile bleibt, wenn sie herausrollt.
  const [held, setHeld] = useState<string>();
  const kept = editing?.kind === "rename" ? editing.item.id : held;
  const { height: rowHeight, style: listStyle, parts } = useRowWindow("drive", list, rows.length, useMemo(() => (kept ? order.indexOf(kept) : -1), [order, kept]), newFolder ? 1 : 0);
  /** Zeile nach Nummer anwählen, auch eine, die noch nicht im DOM steht. */
  const focusRow = (i: number) => {
    const id = order[i];
    if (!id) return;
    flushSync(() => setHeld(id));
    list.current?.querySelector<HTMLElement>(`[data-drive-row="${CSS.escape(id)}"] a.drive-open`)?.focus();
  };
  const inTrash = tab === "trash";
  const searchable = !listing || !listing.empty || listing.filtered;
  // „Neu… → File“ aus der Hülle (shell/createIntent.ts): Dateiauswahl wie „Upload files“.
  // Ein Ordner, den es nicht mehr gibt, nimmt nichts an: sonst landete alles ohne Rückfrage oben in „My Drive“ (E9-012).
  const closed = inTrash || !!listing?.missing;
  // Solange der leere Bereich „Upload files“ selbst anbietet, steht es nicht noch einmal im Kopf.
  const offered = !closed && tab === "drive" && !!listing?.empty && !listing.filtered && !newFolder;
  useCreateIntent("file", () => picker.current?.click(), !closed);
  const folderID = tab === "drive" ? route.folder : undefined;

  // Suche im Inhalt (PDF, Text): über das ganze Drive, nicht nur den offenen Ordner; läuft Datei für Datei.
  const [found, setFound] = useState<{ query: string; scanning: boolean; files: { file: DriveItem & { kind: "file" }; hits: ContentHit[] }[] }>();
  const needle = tab === "trash" ? "" : query.trim();
  // Welche Dateien mit welchem Inhalt: Umbenennen und Sterne ändern daran nichts, ein neuer Inhalt und der Papierkorb schon.
  const contents = useMemo(() => (snap && ix ? snap.files.filter((f) => !driveTrashed(ix, f)).map((f) => f.id + ":" + f.asset.id).join(" ") : ""), [snap, ix]);
  useEffect(() => {
    if (!snap || !ix || needle.length < CONTENT_QUERY_MIN) { setFound(undefined); return; }
    let alive = true;
    const wait = setTimeout(() => void (async () => {
      const files: { file: DriveItem & { kind: "file" }; hits: ContentHit[] }[] = [];
      setFound({ query: needle, scanning: true, files });
      for (const file of snap.files) {
        if (driveTrashed(ix, file)) continue;
        const text = await fileText(client, file);
        if (!alive) return;
        const hits = text ? contentHits(text.pages, needle, { paged: text.paged }) : [];
        if (hits.length) { files.push({ file, hits }); setFound({ query: needle, scanning: true, files: [...files] }); }
      }
      setFound({ query: needle, scanning: false, files: [...files] });
    })(), 250);
    return () => { alive = false; clearTimeout(wait); };
  }, [client, needle, contents]);
  // Nur was zur jetzigen Suche und zum jetzigen Inhalt gehört (E9-016); der Name kommt aus dem neuesten Stand.
  const hitFiles = !found || !ix || found.query !== needle ? [] : found.files.flatMap(({ file, hits }) => {
    const now = ix.byID.get(file.id);
    return now?.kind === "file" && now.asset.id === file.asset.id && !driveTrashed(ix, now) ? [{ file: now, hits }] : [];
  });
  const scanning = !!found && found.query === needle && found.scanning;
  const matches = hitFiles.reduce((n, f) => n + f.hits.reduce((m, h) => m + h.count, 0), 0);
  /** Dateien, deren Treffer alle dastehen; sonst die ersten Seiten. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { setUnfolded(new Set()); }, [needle]);
  const placeOf = (it: DriveItem) => ["My Drive", ...(ix ? drivePath(ix, driveParent(ix.byID, it)).map((f) => f.name) : [])].join(" / ");

  // Der Rückweg steht auch in der gemeinsamen Liste (shell/pageUndo.ts), damit ⌘Z hier dasselbe zurücknimmt.
  const say = useCallback((text: string, undo?: () => Promise<unknown>, redo?: () => Promise<unknown>) => {
    const back = undo && offerUndo(undefined, () => { setToast(undefined); return undo(); }, { label: text, redo });
    setToast((t) => ({ id: (t?.id ?? 0) + 1, text, ...(back ? { undo: back } : {}) }));
  }, []);
  const run = useCallback(async (body: () => Promise<unknown>) => {
    try { await body(); } catch (e) { say(message(e)); }
  }, [say]);

  // MARK: Aktionen

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // Eine Warteschlange: was dazukommt, während noch geladen wird, reiht sich ein. Ein Fortschritt, ein Ergebnis (E9-018).
  const queue = useRef<{ file: File; into: string | undefined }[]>([]);
  const adding = useRef(false);
  const addFiles = useCallback(async (files: readonly File[], into: string | undefined) => {
    queue.current.push(...files.map((file) => ({ file, into })));
    if (files.length === 0 || adding.current) return;
    adding.current = true;
    let done = 0, tried = 0;
    const failed: string[] = [];
    for (let next = queue.current.shift(); next; next = queue.current.shift()) {
      const { file: f, into } = next;
      const total = ++tried + queue.current.length;
      setBusy(total === 1 ? `Adding “${f.name}”…` : `Adding ${tried} of ${total}…`);
      if (f.size > DEFAULT_MAX_ASSET_BYTES) { failed.push(`“${f.name}” is larger than ${formatBytes(DEFAULT_MAX_ASSET_BYTES)}.`); continue; }
      try {
        const bytes = await f.arrayBuffer();
        const asset = await client.assetPut(f.name, bytes, f.type || undefined);
        await client.drive({ op: "addFile", asset: { ...asset }, ...(into ? { folderID: into } : {}) });
        done += 1;
      } catch (e) {
        // Ein Ordner, den der Browser als Datei meldet, lässt sich nicht lesen.
        failed.push(e instanceof DOMException ? `“${f.name}” couldn't be read. Folders can't be dropped yet.` : `“${f.name}” couldn't be added: ${message(e)}`);
      }
    }
    adding.current = false;
    // Inzwischen eine Datei geöffnet: diese Liste gibt es nicht mehr, ein Fehler muss trotzdem ankommen.
    if (!alive.current) { if (failed.length) await showMessage(failed.join("\n"), { title: failed.length === 1 ? "1 file was not added" : `${failed.length} files were not added` }); return; }
    setBusy(undefined);
    say(uploadSummary(done, failed));
  }, [client, say]);

  /** Nur was bearbeitet wurde, fällt aus der Auswahl; inzwischen Gewähltes bleibt (E9-019). */
  const unpick = (ids: readonly string[]) => setSelected((s) => { const n = new Set(s); for (const id of ids) n.delete(id); return n.size === s.size ? s : n; });
  const trash = (ids: readonly string[]) => run(async () => {
    const n = await client.drive<number>({ op: "trash", ids: [...ids] });
    unpick(ids);
    if (n > 0) say(n === 1 ? "Moved to Trash" : `Moved ${n} items to Trash`, () => client.drive({ op: "restore", ids: [...ids] }), () => client.drive({ op: "trash", ids: [...ids] }));
  });
  const restore = (ids: readonly string[]) => run(async () => {
    const n = await client.drive<number>({ op: "restore", ids: [...ids] });
    unpick(ids);
    if (n > 0) say(n === 1 ? "Restored" : `Restored ${n} items`, () => client.drive({ op: "trash", ids: [...ids] }), () => client.drive({ op: "restore", ids: [...ids] }));
  });
  const move = (ids: readonly string[], to: string | undefined, label: string) => run(async () => {
    if (!ix) return;
    const before = new Map(ids.map((id) => [id, ix.byID.get(id) ? driveParent(ix.byID, ix.byID.get(id)!) : undefined] as const));
    const n = await client.drive<number>({ op: "move", ids: [...ids], ...(to ? { folderID: to } : {}) });
    unpick(ids);
    if (n === 0) return;
    say(`Moved to ${label}`, async () => {
      const groups = new Map<string | undefined, string[]>();
      for (const [id, parent] of before) groups.set(parent, [...(groups.get(parent) ?? []), id]);
      for (const [parent, group] of groups) await client.drive({ op: "move", ids: group, ...(parent ? { folderID: parent } : {}) });
    }, () => client.drive({ op: "move", ids: [...ids], ...(to ? { folderID: to } : {}) }));
  });
  const star = (ids: readonly string[], on: boolean) => run(() => client.drive({ op: "star", ids: [...ids], on }));
  const open = (it: DriveItem) => { dropSecondClick(); onNavigate(it.kind === "folder" ? { name: "drive", folder: it.id } : { name: "drive", file: it.id }); };
  const download = (it: DriveItem) => run(async () => { if (it.kind === "file") await downloadFile(client, it); });

  const pickTarget = (ids: readonly string[], at: Element | { x: number; y: number }) => {
    if (!snap || !ix) return;
    const entries: MenuEntry[] = moveTargets(snap, ids, ix).map((t) => ({ label: t.label, icon: t.id ? "folder" : "drive", ...(t.path ? { hint: t.path } : {}), run: () => void move(ids, t.id, t.id ? `“${t.label}”` : "My Drive") }));
    showMenu(entries, at, { label: "Move to" });
  };

  const shared = (it: DriveItem): MenuEntry[] => {
    const acts = sharedObjectActions({ type: it.kind === "folder" ? "folder" : "file", id: it.id }, document.body);
    return acts.length ? [{ separator: true }, ...acts.map((a): MenuEntry => ({ label: a.label, ...(a.icon ? { icon: a.icon } : {}), run: a.run }))] : [];
  };
  const menuFor = (it: DriveItem, at: Element | { x: number; y: number }) => {
    // Rechtsklick auf eine ausgewählte Zeile gilt für die ganze Auswahl.
    const ids = picked.includes(it.id) && picked.length > 1 ? picked : [it.id];
    const many = ids.length > 1;
    const entries: MenuEntry[] = inTrash
      ? [
          ...(it.kind === "file" && !many ? [{ label: "Open", icon: "page", run: () => open(it) }] : []),
          { label: many ? `Restore ${ids.length} items` : "Restore", icon: "restore", run: () => void restore(ids) },
          { separator: true },
          { label: "Delete forever…", icon: "trash", danger: true, run: () => setConfirm({ ids }) },
        ]
      : [
          ...(many ? [] : [{ label: "Open", icon: it.kind === "folder" ? "folder" : "page", run: () => open(it) } satisfies MenuEntry, { label: "Rename…", icon: "edit", hint: ACTION_KEYS.edit, run: () => setEditing({ kind: "rename", item: it }) } satisfies MenuEntry]),
          { label: "Move to…", icon: "move", hint: "M", run: () => pickTarget(ids, at) },
          { label: it.starred ? "Remove star" : "Star", icon: "star", hint: "B", run: () => void star(ids, !it.starred) },
          ...(it.kind === "file" && !many ? [{ label: "Download", icon: "download", hint: "D", run: () => void download(it) } satisfies MenuEntry] : []),
          // Review 3: die gemeinsamen Befehle des Dings (Connected, verknüpfte Aufgabe, Link) wie beim Rechtsklick anderswo
          ...(many ? [] : shared(it)),
          { separator: true },
          { label: many ? `Move ${ids.length} items to Trash` : "Move to Trash", icon: "trash", hint: "⌫", danger: true, run: () => void trash(ids) },
        ];
    showMenu(entries, at, { label: it.name });
  };

  // MARK: Auswahl und Tasten

  const toggle = (id: string) => {
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    anchor.current = id;
  };
  const onRowClick = (e: MouseEvent, it: DriveItem) => {
    e.preventDefault();
    if (e.shiftKey) setSelected(new Set(rangeSelect(order, anchor.current, it.id)));
    else if (e.metaKey || e.ctrlKey) toggle(it.id);
    else if (inTrash && it.kind === "folder") toggle(it.id);
    else open(it);
  };
  // Tasten gelten im ganzen Bereich, nicht erst nach einem Klick in die Liste (Elija, 11. 12. 2026).
  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    // Aus der Suche führen Esc und ↓ zurück in die Liste.
    if (e.target instanceof HTMLInputElement && e.target.closest(".drive-search") && (e.key === "Escape" || e.key === "ArrowDown" || e.key === "Enter") && !e.isComposing) {
      const hit = root.current?.querySelector<HTMLElement>("[data-drive-hit] a.drive-open");
      if (order.length || hit || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (order.length) focusRow(0); else if (hit) hit.focus(); else e.target.blur(); }
      return;
    }
    if (!driveKeyFree(e)) return;
    // Pfeile, Enter und Anfang/Ende gehören dem, was den Fokus hat: in der Seitenleiste wandern sie dort (Astra,
    // 27.12.2026, M228). Die Buchstaben gelten weiter im ganzen Bereich.
    const at = e.target instanceof Element ? e.target : null;
    if (e.key.length > 1 && e.key !== "Escape" && at && !idleFocus(at) && !root.current?.contains(at)) return;
    // Zeilen der Liste und darunter die Treffer im Inhalt: j/k laufen durch beide.
    const hits = [...(root.current?.querySelectorAll<HTMLElement>("[data-drive-hit]") ?? [])];
    const links = order.length + hits.length;
    const focusAt = (i: number) => { if (i < order.length) focusRow(i); else hits[i - order.length]?.querySelector<HTMLElement>("a.drive-open")?.focus(); };
    const li = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-drive-row], [data-drive-hit]") ?? null;
    const it = li && ix ? ix.byID.get(li.dataset.driveRow!) : undefined;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    const step = (d: 1 | -1) => {
      const hit = li ? hits.indexOf(li) : -1;
      const at = hit >= 0 ? order.length + hit : li ? order.indexOf(li.dataset.driveRow!) : -1;
      focusAt(at < 0 ? (d === 1 ? 0 : links - 1) : Math.max(0, Math.min(links - 1, at + d)));
    };
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") { if (li) { done(); setSelected(new Set(order)); } return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const up = (): boolean => {
      if (tab !== "drive" || !route.folder) return false;
      const here = ix?.byID.get(route.folder);
      const parent = here ? driveParent(ix!.byID, here) : undefined;
      onNavigate(parent ? { name: "drive", folder: parent } : { name: "drive" });
      return true;
    };
    switch (e.key) {
      case "j": case "ArrowDown": done(); step(1); return;
      case "k": case "ArrowUp": done(); step(-1); return;
      case "Home": if (links) { done(); focusAt(0); } return;
      case "End": if (links) { done(); focusAt(links - 1); } return;
      case "Escape": if (picked.length) { done(); setSelected(new Set()); } else if (up()) done(); return;
      case "h": if (up()) done(); return;
      case "n": if (offered && !e.repeat) { done(); picker.current?.click(); } return;
      case "N": if (!closed) { done(); setEditing({ kind: "folder" }); } return;
      case "1": case "2": case "3": case "4": {
        done();
        const v = (["drive", "recent", "starred", "trash"] as const)[Number(e.key) - 1]!;
        onNavigate(v === "drive" ? { name: "drive" } : { name: "drive", view: v });
        return;
      }
    }
    if (!it || !li || e.repeat) return;
    const ids = picked.includes(it.id) ? picked : [it.id];
    switch (e.key) {
      case "l": done(); if (!(inTrash && it.kind === "folder")) open(it); return;
      case "x": done(); toggle(it.id); return;
      case ACTION_KEYS.more: done(); menuFor(it, li.querySelector(".drive-c-actions") ?? li); return;
      case ACTION_KEYS.edit: if (!inTrash) { done(); setEditing({ kind: "rename", item: it }); } return;
      case "r": if (inTrash) { done(); void restore(ids); } return;
      case "b": if (!inTrash) { done(); void star(ids, !it.starred); } return;
      case "m": if (!inTrash) { done(); pickTarget(ids, li); } return;
      case "d": if (!inTrash && it.kind === "file") { done(); void download(it); } return;
      case "Delete": case "Backspace": done(); if (inTrash) setConfirm({ ids }); else void trash(ids); return;
    }
  };
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: globalThis.KeyboardEvent) => keys.current(e);
    // In der Einfangphase: vor den Tasten der Hülle (⌘A, Pfeile), aber nie unter Menü, Dialog oder im Textfeld.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [paneActive]);

  // MARK: Ziehen und Ablegen

  const onDragStart = (e: DragEvent, it: DriveItem) => {
    const ids = picked.includes(it.id) ? picked : [it.id];
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
    setHeld(it.id);
  };
  const dragged = (e: DragEvent): string[] => {
    try { const v = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
  };
  /** Ablegen auf einem Ordner (Zeile oder Pfad): Dateien vom Rechner hochladen, Zeilen verschieben. */
  const dropOn = (to: string | undefined, label: string) => ({
    onDragOver: (e: DragEvent) => {
      if (inTrash || (!hasFiles(e) && !hasItems(e))) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = hasItems(e) ? "move" : "copy";
      setDropTarget(to ?? "");
    },
    onDragLeave: () => setDropTarget((t) => (t === (to ?? "") ? undefined : t)),
    onDrop: (e: DragEvent) => {
      if (inTrash) return;
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(undefined);
      setDropping(false);
      if (hasItems(e)) void move(dragged(e).filter((id) => id !== to), to, label);
      else void addFiles([...e.dataTransfer.files], to);
    },
  });
  const screenDrop = {
    onDragOver: (e: DragEvent) => { if (!closed && tab === "drive" && hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDropping(true); } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); },
    onDrop: (e: DragEvent) => {
      if (inTrash || tab !== "drive" || !hasFiles(e)) return;
      e.preventDefault();
      setDropping(false);
      if (closed) return;
      void addFiles([...e.dataTransfer.files], folderID);
    },
  };

  const header = (by: DriveSort, label: string, cls: string) => (
    <span className={cls} role="columnheader" aria-sort={sort.by === by ? (sort.desc ? "descending" : "ascending") : undefined}>
      <BasedButton label={sort.by === by ? `${label} ${sort.desc ? "↓" : "↑"}` : label} ariaLabel={`Sort by ${label.toLowerCase()}`} variant="ghost"
        onClick={() => setSort(sort.by === by ? { by, desc: !sort.desc } : { by, desc: by === "modified" || by === "size" })} />
    </span>
  );

  return (
    <div ref={root} className="content drive" data-testid="drive-screen" data-dropping={dropping ? "" : undefined} {...screenDrop}>
      <AreaKeys testID="drive-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: ACTION_KEYS.create, label: "upload" }, { keys: "Shift+N", label: "new folder" }, ...(inTrash ? [{ keys: "R", label: "restore" }] : [{ keys: ACTION_KEYS.edit, label: "rename" }]), { keys: ACTION_KEYS.search, label: "search" }, { keys: ACTION_KEYS.more, label: "actions" }]} />
      <DriveSidebar snap={snap} route={route} onNavigate={onNavigate} onLibrary={onLibrary} google={google} {...(closed ? {} : { onNewFolder: () => setEditing({ kind: "folder" }) })} />
      <div className="column drive-column">
        <AreaActions count={<p className={listing?.filtered ? "t-meta area-count" : "sr-only"} role="status" data-head-count="" data-testid="drive-count">{listing ? [rows.length || listing.filtered && !hitFiles.length ? countLabel(rows.length) : "", hitFiles.length ? `${hitFiles.length === 1 ? "1 document" : `${hitFiles.length.toLocaleString("en-US")} documents`} by content` : ""].filter(Boolean).join(" · ") : ""}</p>}
          main={closed || offered ? undefined : { label: "Upload files", onClick: () => picker.current?.click() }}
          more={inTrash ? undefined : [
            ...(closed ? [] : [{ label: "New folder…", keys: "Shift+N", onSelect: () => setEditing({ kind: "folder" as const }) }]),
            // Am Telefon gibt es keine Seitenleiste: Ohne diese Zeilen kam man an Gelöschtes nicht mehr heran.
            ...(phone ? [{}, ...(["recent", "starred", "trash"] as const).filter((v) => v !== tab).map((v) => ({ label: { recent: "Recent", starred: "Starred", trash: "Trash" }[v], onSelect: () => onNavigate({ name: "drive", view: v }) }))] : []),
            ...(tab !== "drive" || route.folder || isGuest() ? [] : [{}, { label: "iCloud Drive access…", onSelect: () => setSources("icloud" as const) },
              { label: "Google Drive access…", onSelect: () => setSources("google" as const) },
              { label: "Review changed files…", onSelect: () => setSources("automate" as const) }]),
          ]}>
          {/* Gefiltert sieht man nicht, was alles verschwände: dann gibt es den Knopf nicht (wie im Papierkorb der Seiten). */}
          {inTrash && rows.length > 0 && !listing?.filtered ? <BasedButton label="Empty Trash" variant="danger" onClick={() => setConfirm({ ids: order, all: true })} /> : null}
        </AreaActions>
        {sideShown ? null : <LibraryTabs value="drive" onNavigate={(to) => { if (to !== "drive") onNavigate({ name: to }); }} />}
        {/* Ohne Dateien gibt es nichts zu suchen und zu ordnen. */}
        {searchable || !sideShown ? <BasedToolbar label="Files tools" className="based-tools based-tools-filters drive-bar">
          <StoragePicker route={route} onNavigate={onNavigate} google={google} />
          {searchable ? <>
          <BasedPicker label="Type" brief options={[...KIND_FILTERS]} value={kind} defaultValue="all" onChange={setKind} testID="drive-kind" />
          {/* Breit sortieren die Spaltenköpfe (drive.css). */}
          <span className="drive-sort"><BasedPicker label="Sort" brief options={[...SORTS]} value={sort.by} defaultValue={defaultOrder(tab).by} testID="drive-sort"
            onChange={(v) => setSort({ by: v as DriveSort, desc: v === "modified" || v === "size" })} /></span>
          <span className="based-tools-search drive-search">
            <BasedField label={route.folder && listing?.path.length ? `Search in ${listing.path[listing.path.length - 1]!.name}` : "Search Drive"} labelHidden type="search"
              placeholder={route.folder && listing?.path.length ? `Search in ${listing.path[listing.path.length - 1]!.name}` : "Search Drive"} value={query} onChange={setQuery} />
          </span>
          </> : null}
        </BasedToolbar> : null}
        {tab === "drive" && !route.folder && !isGuest() && <DriveSources panel={sources} show={setSources} client={client} navigate={onNavigate} google={google} />}

        {tab === "drive" && listing && listing.path.length > 0 ? (
          <nav className="drive-path" aria-label="Folder path" data-testid="drive-path">
            <span className="drive-crumb" data-drop={dropTarget === "" ? "" : undefined} {...dropOn(undefined, "My Drive")}>
              <BasedButton label="My Drive" variant="ghost" onClick={() => onNavigate({ name: "drive" })} />
            </span>
            {listing.path.map((f, i) => (
              <span key={f.id} className="drive-crumb" data-drop={dropTarget === f.id ? "" : undefined} {...(i < listing.path.length - 1 ? dropOn(f.id, `“${f.name}”`) : {})}>
                <span className="drive-sep" aria-hidden="true">/</span>
                {i < listing.path.length - 1
                  ? <BasedButton label={f.name} variant="ghost" onClick={() => onNavigate({ name: "drive", folder: f.id })} />
                  : <strong className="drive-here" aria-current="page">{f.name}</strong>}
              </span>
            ))}
          </nav>
        ) : null}

        {picked.length > 0 ? (
          <div className="drive-selection" role="toolbar" aria-label="Selection" data-testid="drive-selection">
            <span className="t-label drive-selection-count">{picked.length === 1 ? "1 selected" : `${picked.length} selected`}</span>
            {inTrash ? (
              <>
                <BasedButton label="Restore" onClick={() => void restore(picked)} />
                <BasedButton label="Delete forever" variant="danger" onClick={() => setConfirm({ ids: picked })} />
              </>
            ) : (
              <>
                <BasedButton label="Move to…" onClick={(() => { const b = list.current; if (b) pickTarget(picked, b.querySelector(`[data-drive-row="${CSS.escape(picked[0]!)}"]`) ?? b); })} />
                <BasedButton label="Star" onClick={() => void star(picked, true)} />
                <BasedButton label="Move to Trash" variant="danger" onClick={() => void trash(picked)} />
              </>
            )}
            <BasedButton label="Clear" variant="ghost" ariaLabel="Clear selection" onClick={() => setSelected(new Set())} />
          </div>
        ) : null}

        {!listing ? (
          <div className="screen-loading" role="status" aria-label="Loading" />
        ) : listing.empty && listing.filtered && matches > 0 && !newFolder ? null : listing.empty && !newFolder ? (
          // Gleicher Leerzustand wie in jedem Bereich (BasedEmpty, 14.12.2026), statt einer eigenen Fläche.
          <BasedEmpty testID="drive-empty" {...(tab === "drive" && !listing.filtered && !listing.missing ? { figure: <EmptyDesk area="drive" /> } : {})} icon={<Icon name={inTrash ? "trash" : tab === "starred" ? "star" : listing.filtered ? "search" : "drive"} />}
            // Am Telefon zieht niemand Dateien herein.
            title={listing.empty.title} {...(listing.empty.text && !(phone && offered) ? { description: listing.empty.text } : {})}
            {...(listing.missing ? { action: { label: "Back to Drive", onClick: () => onNavigate({ name: "drive" }) } }
              : listing.filtered ? { action: { label: query.trim() && kind !== "all" ? "Clear search and filter" : query.trim() ? "Clear search" : "Clear filter", onClick: () => { setQuery(""); setKind("all"); } } }
              : tab === "drive" ? { action: { label: "Upload files", keys: ACTION_KEYS.create, onClick: () => picker.current?.click() } } : {})} />
        ) : (
          <div className="group drive-table" role="table" aria-label={inTrash ? "Files in Trash" : "Files"} aria-rowcount={rows.length + 1} data-location={listing.showLocation ? "" : undefined}>
            <div className="drive-head" role="row" data-native-skip="">
              {header("name", "Name", "drive-c-name")}
              {listing.showLocation ? <span className="drive-c-location t-label" role="columnheader">Location</span> : null}
              {header("kind", "Kind", "drive-c-kind")}
              {header("size", "Size", "drive-c-size")}
              {header("modified", inTrash ? "Deleted" : "Modified", "drive-c-modified")}
              <span className="drive-c-actions" role="columnheader" aria-label="Actions" />
            </div>
            <ul ref={list} className="drive-rows" role="rowgroup" data-list-keys="open select" data-arrow-nav="off" data-testid="drive-rows"
              style={listStyle}
              onFocus={(e) => { const id = e.target.closest<HTMLElement>("[data-drive-row]")?.dataset.driveRow; if (id) setHeld(id); }}>
              {newFolder ? (
                <li className="drive-row" role="row" data-naming="">
                  <span className="drive-c-name" role="cell"><span className="drive-open">
                    <span className="tile drive-tile" data-kind="folder"><Icon name={kindIcon("folder")} /></span>
                    <BasedInlineName label="Folder name" value="" placeholder="Folder name" testID="drive-name" onClose={() => setEditing(undefined)}
                      onSave={(name) => client.drive({ op: "createFolder", name, ...(folderID ? { parentID: folderID } : {}) })} />
                  </span></span>
                </li>
              ) : null}
              {parts.flatMap((p) => p.gap ? [<li key={`gap:${p.from}`} aria-hidden="true" style={{ height: p.gap * rowHeight }} />] : rows.slice(p.from, p.to).map((r, i) => (
                <Row key={r.item.id} row={r} at={p.from + i} showLocation={listing.showLocation} inTrash={inTrash} selected={selected.has(r.item.id)}
                  naming={editing?.kind === "rename" && editing.item.id === r.item.id ? { save: (name) => client.drive({ op: "rename", id: r.item.id, name }), close: () => setEditing(undefined) } : undefined} dropping={dropTarget === r.item.id}
                  onClick={onRowClick} onMenu={menuFor} onStar={(it) => void star([it.id], !it.starred)} onRestore={(it) => void restore([it.id])} onDragStart={onDragStart}
                  drop={r.item.kind === "folder" && !inTrash ? dropOn(r.item.id, `“${r.item.name}”`) : undefined} />
              )))}
            </ul>
          </div>
        )}
        {matches > 0 || scanning ? (
          <section className="drive-content" aria-label="Found inside documents" data-testid="drive-content" data-scanning={scanning ? "" : undefined}>
            <h2 className="t-label drive-content-head">{route.folder ? "Inside documents, all of My Drive" : "Inside documents"} <span className="t-meta" role="status" data-testid="drive-content-count">{contentSummary(matches, hitFiles.length, scanning)}</span></h2>
            {matches > 0 ? (
              <ul className="group drive-hits" data-arrow-nav="off">
                {hitFiles.flatMap(({ file, hits }) => [...(unfolded.has(file.id) ? hits : hits.slice(0, HIT_PAGES)).map((h) => (
                  <li key={`${file.id}:${h.page}`} className="drive-hit" data-drive-hit={file.id} data-name={file.name} data-page={h.page}>
                    <a className="drive-open" href={"#" + driveRouteToHash({ name: "drive", file: file.id, ...(h.page > 1 ? { page: h.page } : {}) })}
                      onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onNavigate({ name: "drive", file: file.id, ...(h.page > 1 ? { page: h.page } : {}) }); }}>
                      <span className="tile drive-tile" data-kind={driveKind(file)}><Icon name={kindIcon(driveKind(file))} /></span>
                      <span className="drive-hit-text">
                        <span className="drive-hit-name">{file.name}{h.page > 0 ? <span className="t-meta"> · Page {h.page}</span> : null}{h.count > 1 ? <span className="t-meta"> · {h.count} matches</span> : null}<span className="t-meta"> · {placeOf(file)}</span></span>
                        <span className="t-desc drive-snippet">{h.before}<mark>{h.match}</mark>{h.after}</span>
                      </span>
                    </a>
                  </li>
                )), ...(hits.length > HIT_PAGES && !unfolded.has(file.id) ? [
                  <li key={file.id + ":more"}><BasedButton label={hits.length - HIT_PAGES === 1 ? "Show 1 more page" : `Show ${hits.length - HIT_PAGES} more pages`} ariaLabel={`Show all pages of ${file.name} that match`} variant="ghost"
                    onClick={() => setUnfolded((all) => new Set(all).add(file.id))} /></li>] : [])])}
              </ul>
            ) : null}
          </section>
        ) : null}

      </div>

      {dropping ? <div className="drive-drop" aria-hidden="true"><span className="t-label">Drop files to add them {listing?.path.length ? `to “${listing.path[listing.path.length - 1]!.name}”` : "to your Drive"}</span></div> : null}

      {/* Dateiauswahl des Systems – der eine Dialog, den nur der Browser öffnen kann. */}
      <input ref={picker} type="file" multiple hidden tabIndex={-1} aria-hidden="true" data-testid="drive-file-input"
        onChange={(e) => { const files = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ""; void addFiles(files, folderID); }} />

      <BasedConfirm open={confirm !== undefined} onClose={() => setConfirm(undefined)}
        title={confirm?.all ? "Empty the Trash?" : confirm && confirm.ids.length > 1 ? `Delete ${confirm.ids.length} items forever?` : "Delete forever?"}
        description={confirm?.all ? `${countLabel(confirm.ids.length)} and everything in deleted folders will be gone for good. This can't be undone.` : "Folders are deleted with everything in them. This can't be undone."}
        actionLabel={confirm?.all ? "Empty Trash" : "Delete forever"}
        onConfirm={async () => {
          if (!confirm) return;
          await run(() => client.drive({ op: "deleteForever", ids: confirm.ids }));
          unpick(confirm.ids);
        }} />

      <BasedToast key={busy ? "busy" : toast?.id} open={busy !== undefined || toast !== undefined} {...(busy ? {} : { onClose: () => setToast(undefined) })} testID="drive-toast"
        action={!busy && toast?.undo ? <BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={() => { toast.undo?.(); setToast(undefined); }} /> : undefined}>
        {busy ?? toast?.text}
      </BasedToast>
    </div>
  );
}

interface RowProps {
  row: DriveRow;
  /** Nummer in der ganzen Liste (nicht alle Zeilen stehen im DOM). */
  at: number;
  showLocation: boolean;
  inTrash: boolean;
  selected: boolean;
  dropping: boolean;
  onClick: (e: MouseEvent, it: DriveItem) => void;
  onMenu: (it: DriveItem, at: Element | { x: number; y: number }) => void;
  onStar: (it: DriveItem) => void;
  onRestore: (it: DriveItem) => void;
  onDragStart: (e: DragEvent, it: DriveItem) => void;
  /** Der Name wird gerade in der Zeile geändert. */
  naming: { save: (name: string) => Promise<unknown>; close: () => void } | undefined;
  drop: { onDragOver: (e: DragEvent) => void; onDragLeave: () => void; onDrop: (e: DragEvent) => void } | undefined;
}

function Row({ row, at, showLocation, inTrash, selected, dropping, onClick, onMenu, onStar, onRestore, onDragStart, drop, naming }: RowProps) {
  const it = row.item;
  const [base, ext] = it.kind === "file" ? splitExtension(it.name) : [it.name, ""];
  const href = "#" + driveRouteToHash(it.kind === "folder" ? { name: "drive", folder: it.id } : { name: "drive", file: it.id });
  const when = fromSwift(row.modified);
  return (
    <li className="drive-row" role="row" aria-rowindex={at + 2} data-row-at={at} data-drive-row={it.id} data-name={it.name} data-kind={row.kind} data-selected={selected ? "" : undefined} data-drop={dropping ? "" : undefined}
      aria-selected={selected} draggable={!inTrash && !naming} onDragStart={(e) => onDragStart(e, it)} {...(drop ?? {})}
      onClick={(e) => {
        if (naming || (e.target as Element).closest("a, button, input, .drive-c-actions")) return;
        onClick(e, it);
      }}
      onContextMenu={(e) => { e.preventDefault(); onMenu(it, { x: e.clientX, y: e.clientY }); }}>
      <span className="drive-c-name" role="cell">
        {naming ? <span className="drive-open">
          <span className="tile drive-tile" data-kind={row.kind}><Icon name={kindIcon(row.kind)} /></span>
          {/* Bei einer Datei ist nur der Name markiert, nicht die Endung. */}
          <BasedInlineName label={`Name of ${it.name}`} value={it.name} select={base.length} onSave={naming.save} onClose={naming.close} testID="drive-name" />
        </span> : <a className="drive-open" href={href} draggable={false} onClick={(e) => onClick(e, it)} title={it.name}>
          <span className="tile drive-tile" data-kind={row.kind}><Icon name={kindIcon(row.kind)} /></span>
          <span className="drive-name"><span className="drive-base">{base}</span>{ext ? <span className="drive-ext">{ext}</span> : null}</span>
        </a>}
      </span>
      {showLocation ? <span className="drive-c-location t-desc" role="cell" title={row.location || "My Drive"}>{row.location || "My Drive"}</span> : null}
      <span className="drive-c-kind t-desc" role="cell">{KIND_LABEL[row.kind]}</span>
      <span className="drive-c-size t-desc" role="cell">{row.size}</span>
      <time className="drive-c-modified t-desc" role="cell" dateTime={when.toISOString()} title={when.toLocaleDateString("en-US", { dateStyle: "medium" }) + ", " + when.toLocaleTimeString("en-GB")}>{relative(when)}</time>
      <span className="drive-c-actions" role="cell">
        {inTrash
          ? <BasedIconButton label={`Restore ${it.name}`} tooltip="Restore" icon={<Icon name="restore" />} onClick={() => onRestore(it)} />
          : <BasedIconButton label={it.starred ? `Remove star from ${it.name}` : `Star ${it.name}`} tooltip={it.starred ? "Remove star" : "Star"} pressed={it.starred} icon={<Icon name="star" filled={it.starred} />} onClick={() => onStar(it)} />}
        <BasedIconButton label={`Actions for ${it.name}`} tooltip="More" icon={<Icon name="more" />} onClick={(el) => onMenu(it, el)} />
      </span>
    </li>
  );
}
