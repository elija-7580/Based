// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268 (Whiteboard 6): Was sich mit einer Auswahl machen lässt. Dieselbe Liste steht nach dem Lasso als Leiste an der
// Auswahl, im Rechtsklick-Menü und in den Menüs der Apps (apps/web/src/mobile/NativeBoard.tsx). Was gerade nicht geht,
// fehlt, statt grau dazustehen.
import { insertBoardPageCards, insertPageFromBoard, makeRecordID, stepBoardPage, type BoardPageStep, type BoardRect, type WBShape, type WorkspaceStore } from "@based/core";
import { BasedButton } from "@based/ui/astryx";
import type { BoardController } from "./controller.js";

/** Auswahl für den Chat: die Objekte und ihr Text in Leserichtung. `cut`: gekürzt; `ink`: Handschrift liegt dabei, aber nicht im Text. */
export interface BoardAsk { blocks: string[]; text: string; cut?: boolean; ink?: boolean }
export interface BoardSelectionAction { id: "read" | "cleanUp" | "toPage" | "linkPage" | "ask"; label: string; icon: string; run: () => void }

/** So viel Text geht höchstens an den Chat (wie bei markiertem Text im Editor). */
export const ASK_MAX = 6000;

export type StepBoardPage = (pageID: string, step: BoardPageStep) => Promise<string>;
export interface BoardSelectionHost {
  store: WorkspaceStore;
  pageID: string;
  /** Seite wählen wie mit ⌘K; ohne fehlt „Link a page“. */
  pickPage?: (() => Promise<string | undefined>) | undefined;
  titleOf?: ((pageID: string) => string | undefined) | undefined;
  /** Chat mit der Auswahl öffnen; ohne (kein Chat, Gast, Telefon) fehlt „Ask“. */
  onAsk?: ((ask: BoardAsk) => void) | undefined;
  /** Handschrift der Auswahl lesen; ohne (AI aus, Gast) fehlt „Read handwriting“. */
  onRead?: ((ink: readonly WBShape[]) => void) | undefined;
  /** Die neue Seite im ganzen Workspace wegräumen oder zurückholen (`stepBoardPage`); ohne: nur in `store`. */
  stepPage?: StepBoardPage | undefined;
  /** Nach der Suche: Fokus zurück auf die Fläche. */
  focus?: (() => void) | undefined;
}

export function boardSelectionActions(ctl: BoardController, host: BoardSelectionHost): BoardSelectionAction[] {
  if (ctl.selection.size === 0 || ctl.editing || ctl.presenting !== undefined) return [];
  const { pageID, pickPage, onAsk, onRead } = host;
  const text = onAsk ? ctl.selectionText : "";
  const ink = onRead ? ctl.handwriting : [];
  return [
    ...(onRead && ink.length ? [{ id: "read" as const, label: "Read handwriting", icon: "boardPen", run: () => onRead(ink) }] : []),
    ...(ctl.canCleanUp ? [{ id: "cleanUp" as const, label: "Clean up shapes", icon: "boardShape", run: () => void ctl.cleanUpShapes() }] : []),
    ...(ctl.canTurnIntoPage ? [{ id: "toPage" as const, label: "Turn into page", icon: "page", run: () => turnIntoPage(ctl, host) }] : []),
    ...(pickPage && ctl.canLinkPage ? [{ id: "linkPage" as const, label: "Link a page", icon: "link", run: () => {
      const ids = new Set(ctl.selection);
      void pickPage().then((id) => {
        if (id && id !== pageID) ctl.linkPage(id, host.titleOf?.(id) ?? "", ids);
        host.focus?.();
      });
    } }] : []),
    ...(onAsk && text !== "" ? [{ id: "ask" as const, label: "Ask", icon: "comment", run: () => onAsk({ blocks: [...ctl.selection], text: text.slice(0, ASK_MAX), cut: text.length > ASK_MAX, ink: ctl.selectionHasInk }) }] : []),
  ];
}

/** Je Board einer nach dem anderen: ⌘Z und gleich ⇧⌘Z kommen in dieser Reihenfolge an, auch bei mehreren neuen Seiten. */
const queues = new WeakMap<BoardController, Promise<unknown>>();

function turnIntoPage(ctl: BoardController, { store, pageID: boardID, stepPage }: BoardSelectionHost): void {
  const step = stepPage ?? (async (id: string, what: BoardPageStep) => stepBoardPage(store, id, what));
  let stamp = "";
  const next = (id: string, what: (stamp: string) => BoardPageStep): Promise<string> => {
    const run = (queues.get(ctl) ?? Promise.resolve()).then(async () => {
      const before = stamp;
      stamp = ""; // scheitert der Schritt, gilt die Seite nicht mehr als unberührt
      return (stamp = await step(id, what(before)));
    });
    queues.set(ctl, run.catch(() => undefined));
    return run;
  };
  const failed = () => ctl.onNotice?.("Could not update the new page. Check it in the sidebar or in Trash.");
  ctl.turnIntoPage((ids) => {
    const page = store.transact("Turn into page", (tx) => insertPageFromBoard(store, tx, boardID, ctl.session.objects, ids, makeRecordID), { undoable: false });
    next(page.pageID, () => ({ do: "stamp" })).catch(failed);
    return page;
  }, {
    undone: (id) => void next(id, (stamp) => ({ do: "trash", stamp })).then((now) => {
      if (now !== "kept") return;
      store.transact("Board pages", (tx) => insertBoardPageCards(store, tx, boardID, [id]), { undoable: false });
      ctl.onNotice?.("The new page has changed since, so it stays on the board.");
    }).catch(failed),
    redone: (id, takeBack) => void next(id, (stamp) => ({ do: "restore", stamp })).then((now) => {
      if (now !== "gone") return;
      const back = takeBack();
      if (back === undefined) return;
      ctl.onNotice?.(back ? "The new page was deleted for good, so the board stays as it was." : "The new page was deleted for good. Undo to get back what was on the board.");
    }).catch(failed),
  });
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

/** So hoch darf das Fenster zur Handschrift werden; so viel braucht es für Satz, zwei Zeilen Text und umbrochene Knöpfe. */
const READING_HIGH = 240, READING_LOW = 176;
/** Ort dieses Fensters: unter der Auswahl wie die Leiste, bei zu wenig Platz darüber. Die Tinte bleibt zum Vergleichen frei. */
export function placeReading(ctl: BoardController, r: BoardRect, colors: boolean): { left: number; top?: number; bottom?: number; maxHeight: number } {
  const { camera, viewport } = ctl, half = Math.min(HALF, viewport.w / 2);
  const left = Math.max(half, Math.min(viewport.w - half, (r.x + r.w / 2 - camera.x) * camera.zoom));
  const edge = (r.y - camera.y) * camera.zoom, end = (r.y + r.h - camera.y) * camera.zoom, above = edge > 64;
  const over = edge - GAP - (colors && above ? COLORS : 0), under = Math.max(GAP, end + GAP + (colors && !above ? COLORS : 0));
  const below = viewport.h - TOOLS - under, high = (room: number) => Math.max(READING_LOW, Math.min(READING_HIGH, room));
  if (below >= READING_LOW || over - GAP < READING_LOW) return { left, top: Math.max(GAP, Math.min(under, viewport.h - TOOLS - READING_LOW)), maxHeight: high(below) };
  return { left, bottom: Math.min(viewport.h - over, viewport.h - GAP - READING_LOW), maxHeight: high(over - GAP) };
}

/** Die Leiste nach dem Lasso. `act` führt aus und gibt den Fokus an die Fläche zurück. */
export function LassoMenu({ actions, left, top, act }: { actions: readonly BoardSelectionAction[]; left: number; top: number; act: (run: () => void) => void }) {
  return (
    <div className="wb-pill wb-lasso-menu" role="toolbar" aria-label="Lasso actions" data-testid="board-lasso-menu" style={{ left, top }}>
      {actions.map((a) => <BasedButton key={a.id} label={a.label} variant="ghost" onClick={() => (a.id === "ask" || a.id === "linkPage" || a.id === "read" ? a.run() : act(a.run))} />)}
    </div>
  );
}
