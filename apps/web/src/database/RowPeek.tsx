// Zeile als Seite im Peek (Notion „Open pages in“): Side Peek = Astryx-Drawer ohne Scrim (die Ansicht dahinter bleibt
// bedienbar), Center Peek = Astryx-Dialog. Inhalt: Titel, Property-Liste (@based/database-ui), Seiteninhalt im
// Editor-Steckplatz. Welche Zeile offen ist und die Reihenfolge fürs Blättern kommen aus @based/database-ui.
import { createContext, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as RPointerEvent } from "react";
import { BasedDetailPanel, BasedDetailOverlay, BasedIconButton } from "@based/ui/astryx";
import { lacksRowContents, loadRowContents, plainText, type WorkspaceStore, WORKSPACE_RUNS_DATABASE_ID } from "@based/core";
import { RowProperties, type PeekRenderProps } from "@based/database-ui";
import { BlockView } from "../components/BlockView.js";
import { slots } from "../slots.js";
import { Icon } from "../icons.js";
import { useBackStep } from "../shell/backSteps.js";
import { MissingPage } from "../shell/MissingPage.js";
import { editorClient } from "../editorSlot.js";
import { peekWidthPref } from "../shell/storage.js";
import { openOverlay } from "@based/ui/native";
import "./rowPeek.css";

/** Im Peek geöffnete Inline-Datenbanken öffnen ihre Zeilen als ganze Seite (keine Peeks in Peeks). */
export const InPeek = createContext(false);

interface Props extends PeekRenderProps {
  databaseTitle: string;
  readOnly: boolean;
  onOpenPage: (id: string) => void;
}

/** 12. 12.: Zeile ohne Titel – beim Öffnen gehört der Fokus dem Titel (die Hülle des Peeks fokussiert `[data-autofocus]`). */
function titleFirst(p: Props): boolean {
  return !p.readOnly && !p.locked && !!p.row && !plainText(p.row.text);
}

function Title({ p }: { p: Props }) {
  const stored = p.row ? plainText(p.row.text) : "";
  const [value, setValue] = useState(stored);
  // Nur eigenes Getipptes bleibt stehen. Ein unberührtes Feld zeigt auch mit Fokus den Namen von jetzt: Sonst schriebe der
  // nächste Buchstabe den alten zurück, wenn die Seite inzwischen woanders umbenannt wurde.
  const typed = useRef(false);
  useEffect(() => { if (!typed.current) setValue(stored); }, [stored, p.rowID]);
  return (
    <h1 className="t-title row-peek-title">
      <input className="title-input" aria-label="Row title" placeholder="Untitled" value={value} readOnly={p.readOnly || p.locked}
        data-autofocus={titleFirst(p) ? "" : undefined}
        onBlur={() => { typed.current = false; setValue(stored); }}
        onChange={(e) => { typed.current = true; setValue(e.target.value); p.store.setText(p.rowID, e.target.value); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
    </h1>
  );
}

/**
 * Beim schnellen Blättern (⌃⇧↑/↓ gehalten) den Editor erst einhängen, wenn man kurz auf einer Seite bleibt: Titel
 * und Properties wechseln sofort, der Editoraufbau (BlockNote) bremst das Blättern sonst spürbar.
 */
function useSettledRow(rowID: string, delay = 180): string {
  const [settled, setSettled] = useState(rowID);
  useEffect(() => {
    if (settled === rowID) return;
    const t = setTimeout(() => setSettled(rowID), delay);
    return () => clearTimeout(t);
  }, [rowID, settled, delay]);
  return settled;
}

/** Die Datenbank führt ihre Zeilen ohne Inhalt: vor dem Editor holen, was in dieser steht. */
function useRowContents(store: WorkspaceStore, rowID: string): "loading" | "ready" | "failed" {
  const [got, setGot] = useState<{ store: WorkspaceStore; rowID: string; ok: boolean }>();
  useEffect(() => {
    let alive = true;
    const done = (ok: boolean) => { if (alive) setGot({ store, rowID, ok }); };
    void loadRowContents(store, [rowID])?.then(() => done(true), () => done(false));
    return () => { alive = false; };
  }, [store, rowID]);
  if (got?.store !== store || got.rowID !== rowID) return lacksRowContents(store) ? "loading" : "ready";
  return got.ok || !lacksRowContents(store) ? "ready" : "failed";
}

function Body({ p }: { p: Props }) {
  const settled = useSettledRow(p.rowID);
  const contents = useRowContents(p.store, p.rowID);
  // BSD-238: per Tastatur geöffnet (Fokus noch im Raster oder nirgends): Fokus in den Peek, damit Esc und Tab dort wirken.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const a = document.activeElement;
    if (a && a !== document.body && a.getAttribute("role") !== "grid") return;
    // Ohne Titel der Titel (`data-autofocus` dort), sonst der Peek selbst.
    const el = bodyRef.current;
    (el?.hasAttribute("data-autofocus") ? el : el?.querySelector<HTMLElement>("[data-autofocus]"))?.focus({ preventScroll: true });
  }, []);
  const client = editorClient();
  if (!p.row && client) return <MissingPage client={client} pageID={p.rowID} className="row-peek-gone" />;
  if (!p.row || p.row.trashedAt !== undefined) return <p className="t-desc row-peek-gone" role="status">This page was deleted.</p>;
  const Editor = slots.PageEditor;
  const Activity = slots.RowActivity;
  const readOnly = p.readOnly || p.locked;
  const RunBody = p.row.parent === "d:" + WORKSPACE_RUNS_DATABASE_ID ? slots.RunBody : undefined;
  const text = Editor
    ? <Editor key={p.rowID} store={p.store} pageID={p.rowID} readOnly={readOnly} onOpenPage={p.onOpenPage} />
    : <BlockView key={p.rowID} store={p.store} pageID={p.rowID} readOnly={readOnly} onOpenPage={p.onOpenPage} />;
  return (
    <InPeek.Provider value={true}>
      <div ref={bodyRef} className="row-peek-body" data-testid="row-peek" data-row-id={p.rowID} data-mode={p.mode} tabIndex={-1} data-autofocus={titleFirst(p) ? undefined : ""}>
        <BasedDetailPanel title={<Title key={"title:" + p.rowID} p={p} />} fields={<RowProperties key={p.rowID} rowID={p.rowID} />} />
        <div className="row-peek-content" data-testid="row-peek-content">
          {contents === "failed" ? <p className="t-desc">This page can't be shown here.</p> : settled !== p.rowID || contents !== "ready"
            ? <p className="t-desc row-peek-loading" aria-busy="true">Opening…</p>
            : RunBody ? <RunBody rowID={p.rowID} readOnly={readOnly} onOpenPage={p.onOpenPage}>{text}</RunBody> : text}
        </div>
        {Activity && settled === p.rowID && contents === "ready" ? <Activity key={p.rowID} rowID={p.rowID} readOnly={readOnly} /> : null}
      </div>
    </InPeek.Provider>
  );
}

/** BSD-373: Breite des Side Peek in px (pro Gerät gemerkt): mindestens so breit wie eine Spalte Text, höchstens 90 %. */
export const PEEK_MIN = 420;
export const clampPeekWidth = (w: number, viewport: number): number => Math.round(Math.max(Math.min(PEEK_MIN, viewport * 0.9), Math.min(w, viewport * 0.9)));

/** Etwas, das Esc zuerst schließen soll (Menü, Popover, anderer Dialog), ist offen. */
function overlayOpen(): boolean {
  return !!openOverlay(document, "[role=menu], [role=listbox]", ".dbui-popover, .bx-emoji, dialog[open]:not(:has(.row-peek-body))");
}

/**
 * BSD-373: Esc schließt den Peek – Reihenfolge: erst Menü/Popover, dann Blockauswahl, dann Peek. Im Editor macht das
 * erste Esc aus der Schreibmarke eine Blockauswahl (wie Notion); das nächste schließt jetzt den Peek, statt zwischen
 * Schreibmarke und Blockauswahl hin und her zu springen. Auch mit dem Fokus in der Ansicht dahinter.
 */
function usePeekEscape(close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    // Dieses Esc gehört der Ansicht dahinter. Danach gilt es als verbraucht: Die Hülle des Peeks hört am Dokument mit und
    // schlösse ihn sonst mit demselben Druck.
    let behind: KeyboardEvent | undefined;
    const claim = (e: KeyboardEvent) => { if (e === behind) e.preventDefault(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const peek = document.querySelector(".row-peek-body");
      if (!peek || overlayOpen()) return;
      const t = e.target instanceof Element ? e.target : null;
      const inPeek = !!t && peek.contains(t);
      if (inPeek) {
        const doc = t.closest(".bx-doc");
        // Schreibmarke im Text: das Esc gehört dem Editor (macht eine Blockauswahl).
        if (doc && !doc.hasAttribute("data-block-selection")) return;
        // BSD-407 Teil 3: Block-Editor – im Textfeld gehört das Esc dem Editor; mit Blockauswahl schließt es den Peek
        if (t.closest("[data-testid=block-editor] [data-editable-id]")) return;
        if (t.closest("input, textarea, select") && !t.matches(".title-input")) return;
      } else {
        // Was die Ansicht dahinter noch aufzuheben hat, geht vor: markierte Zellen, gewählte Zeilen, die Karte an einem Pin.
        if (t?.closest(".dbui-table-wrap, .dbui-list-wrap, .dbui-board-wrap, .dbui-map-canvas, .dbui-chart")?.querySelector("[data-range], [data-testid=selection-bar], .dbui-map-card, .dbui-chart-rows")) { behind = e; return; }
        // Fokus dahinter: Felder und die Tabelle (Esc hebt dort erst Auswahl/Bearbeitung auf) haben Vorrang.
        if (e.defaultPrevented || (t && t.closest("input, textarea, select, [contenteditable=true], [role=grid] .dbui-cell.active"))) return;
      }
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey, true);
    document.body.addEventListener("keydown", claim);
    return () => { document.removeEventListener("keydown", onKey, true); document.body.removeEventListener("keydown", claim); };
  }, []);
}

/** Griff am linken Rand des Side Peek: Ziehen ändert die Breite, Doppelklick setzt sie zurück. */
function ResizeHandle({ width, onWidth }: { width: number; onWidth: (w: number | undefined) => void }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const down = (e: RPointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: width };
  };
  const move = (e: RPointerEvent<HTMLSpanElement>) => {
    const s = start.current;
    if (s) onWidth(clampPeekWidth(s.w + (s.x - e.clientX), window.innerWidth));
  };
  const up = () => { start.current = null; };
  return (
    <span className="row-peek-resize" role="separator" aria-orientation="vertical" aria-label="Resize page" data-testid="row-peek-resize"
      tabIndex={0} aria-valuenow={width} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onDoubleClick={() => onWidth(undefined)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 80 : 20;
        if (e.key === "ArrowLeft") { e.preventDefault(); onWidth(clampPeekWidth(width + step, window.innerWidth)); }
        else if (e.key === "ArrowRight") { e.preventDefault(); onWidth(clampPeekWidth(width - step, window.innerWidth)); }
      }} />
  );
}

/** Standardbreite wie bisher: min(46rem, 60vw). */
const defaultPeekWidth = () => Math.min(46 * 16, window.innerWidth * 0.6);

/**
 * Audit A21/A-R7: beim Schließen geht der Fokus dorthin zurück, wo er beim Öffnen stand (Tabelle, Karte, Balken) –
 * nicht auf body. Ist das Element weg, auf die Tabelle bzw. die Ansicht derselben Datenbank.
 */
function usePeekReturn() {
  const [origin] = useState(() => {
    const a = document.activeElement;
    return a instanceof HTMLElement && a !== document.body ? a : null;
  });
  useEffect(() => {
    const view = origin?.closest<HTMLElement>(".shell-database") ?? null;
    return () => {
      requestAnimationFrame(() => {
        const a = document.activeElement;
        if (a && a !== document.body && a.isConnected) return;
        const to = origin?.isConnected ? origin : view?.isConnected ? view.querySelector<HTMLElement>("[role=grid], [data-row-id][tabindex]") : null;
        to?.focus({ preventScroll: true });
      });
    };
  }, [origin]);
}

export function RowPeek(p: Props) {
  usePeekReturn();
  // Erst geschlossen einhängen, dann öffnen: so meldet sich die Hülle auch dann sauber an (Escape, Fokus), wenn der
  // Peek nach dem Neuladen schon beim ersten Rendern offen ist.
  const [isOpen, setOpen] = useState(false);
  useEffect(() => setOpen(true), []);
  const onOpenChange = (open: boolean) => { if (!open) p.onClose(); };
  usePeekEscape(p.onClose);
  useBackStep(true, p.onClose);
  const stored = useSyncExternalStore(peekWidthPref.subscribe, peekWidthPref.get);
  const width = clampPeekWidth(stored ?? defaultPeekWidth(), window.innerWidth);
  const position = p.index >= 0 ? `${(p.index + 1).toLocaleString("en-US")} of ${p.total.toLocaleString("en-US")}` : "Not in this view";
  const nav = (
    <span className="row-peek-nav">
      <BasedIconButton label="Previous page" tooltip="Previous page (⌃⇧↑)" variant="ghost" icon={<Icon name="up" size={16} />} disabled={!p.onPrev} onClick={() => p.onPrev?.()} />
      <BasedIconButton label="Next page" tooltip="Next page (⌃⇧↓)" variant="ghost" icon={<Icon name="down" size={16} />} disabled={!p.onNext} onClick={() => p.onNext?.()} />
    </span>
  );
  const full = p.onOpenFull
    ? <BasedIconButton label="Open as full page" tooltip="Open as full page" variant="ghost" icon={<Icon name="expand" size={16} />} onClick={() => p.onOpenFull?.()} />
    : null;
  const subtitle = <span className="row-peek-position" data-testid="row-peek-position">{position}</span>;
  return (
    <BasedDetailOverlay open={isOpen} onOpenChange={onOpenChange} title={p.databaseTitle} page={!!p.row && p.row.trashedAt === undefined}
      subtitle={subtitle} navigation={nav} expand={full}
      side={p.mode === "centerPeek" ? undefined : {
        width, handle: <ResizeHandle width={width} onWidth={(w) => peekWidthPref.set(w)} />,
      }}>
      <Body p={p} />
    </BasedDetailOverlay>
  );
}
