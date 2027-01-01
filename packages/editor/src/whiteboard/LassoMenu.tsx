// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268 (Whiteboard 6): Was sich mit einer Auswahl machen lässt. Dieselbe Liste steht nach dem Lasso als Leiste an der
// Auswahl, im Rechtsklick-Menü und in den Menüs der Apps (apps/web/src/mobile/NativeBoard.tsx). Was gerade nicht geht,
// fehlt, statt grau dazustehen.
import { insertPageFromBoard, makeRecordID, type BoardRect, type WorkspaceStore } from "@based/core";
import { BasedButton } from "@based/ui/astryx";
import type { BoardController } from "./controller.js";

/** Auswahl für den Chat: die Objekte und ihr Text in Leserichtung. */
export interface BoardAsk { blocks: string[]; text: string }
export interface BoardSelectionAction { id: "cleanUp" | "toPage" | "linkPage" | "ask"; label: string; icon: string; run: () => void }

/** So viel Text geht höchstens an den Chat (wie bei markiertem Text im Editor). */
const ASK_MAX = 6000;

export interface BoardSelectionHost {
  store: WorkspaceStore;
  pageID: string;
  /** Seite wählen wie mit ⌘K; ohne fehlt „Link a page“. */
  pickPage?: (() => Promise<string | undefined>) | undefined;
  titleOf?: ((pageID: string) => string | undefined) | undefined;
  /** Chat mit der Auswahl öffnen; ohne (kein Chat, Gast, Telefon) fehlt „Ask“. */
  onAsk?: ((ask: BoardAsk) => void) | undefined;
  /** Nach der Suche: Fokus zurück auf die Fläche. */
  focus?: (() => void) | undefined;
}

export function boardSelectionActions(ctl: BoardController, host: BoardSelectionHost): BoardSelectionAction[] {
  if (ctl.selection.size === 0 || ctl.editing || ctl.presenting !== undefined) return [];
  const { store, pageID, pickPage, onAsk } = host;
  const text = onAsk ? ctl.selectionText : "";
  return [
    ...(ctl.canCleanUp ? [{ id: "cleanUp" as const, label: "Clean up shapes", icon: "boardShape", run: () => void ctl.cleanUpShapes() }] : []),
    ...(ctl.canTurnIntoPage ? [{ id: "toPage" as const, label: "Turn into page", icon: "page", run: () => void ctl.turnIntoPage((ids) =>
      store.transact("Turn into page", (tx) => insertPageFromBoard(store, tx, pageID, ctl.session.objects, ids, makeRecordID), { undoable: false })) }] : []),
    ...(pickPage && ctl.canLinkPage ? [{ id: "linkPage" as const, label: "Link a page", icon: "link", run: () => {
      const ids = new Set(ctl.selection);
      void pickPage().then((id) => {
        if (id && id !== pageID) ctl.linkPage(id, host.titleOf?.(id) ?? "", ids);
        host.focus?.();
      });
    } }] : []),
    ...(onAsk && text !== "" ? [{ id: "ask" as const, label: "Ask", icon: "comment", run: () => onAsk({ blocks: [...ctl.selection], text: text.slice(0, ASK_MAX) }) }] : []),
  ];
}

/** Halbe Breite und Höhe der Leiste, Platz für Farb- und Werkzeugleiste (CSS-px). */
const HALF = 232, HIGH = 44, GAP = 14, COLORS = 52, TOOLS = 76;
/** Ort der Leiste auf der Fläche: unter der Auswahl, aber ganz im Bild und über den Werkzeugen. */
export function placeLassoMenu(ctl: BoardController, r: BoardRect, colors: boolean): { left: number; top: number } {
  const { camera, viewport } = ctl, half = Math.min(HALF, viewport.w / 2);
  const above = (r.y - camera.y) * camera.zoom > 64, bottom = (r.y + r.h - camera.y) * camera.zoom;
  const center = (r.x + r.w / 2 - camera.x) * camera.zoom;
  return {
    left: Math.max(half, Math.min(viewport.w - half, center)),
    top: Math.max(GAP, Math.min(viewport.h - TOOLS - HIGH, bottom + GAP + (colors && !above ? COLORS : 0))),
  };
}

/** Die Leiste nach dem Lasso. `act` führt aus und gibt den Fokus an die Fläche zurück. */
export function LassoMenu({ actions, left, top, act }: { actions: readonly BoardSelectionAction[]; left: number; top: number; act: (run: () => void) => void }) {
  return (
    <div className="wb-pill wb-lasso-menu" role="toolbar" aria-label="Lasso actions" data-testid="board-lasso-menu" style={{ left, top }}>
      {actions.map((a) => <BasedButton key={a.id} label={a.label} variant="ghost" onClick={() => (a.id === "ask" || a.id === "linkPage" ? a.run() : act(a.run))} />)}
    </div>
  );
}
