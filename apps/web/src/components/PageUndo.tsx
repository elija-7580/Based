// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-619: Hinweis „Moved to Trash · Undo“ nach dem Löschen oder Verschieben einer Seite (BasedToast, 4 s). Seit
// 24.12.2026 die eine Stelle für ⌘Z und ⇧⌘Z in der ganzen App (shell/pageUndo.ts): der jüngste Schritt geht zurück, gleich
// in welchem Bereich er geschah. Ist sein Hinweis schon weg, sagt „Undone: …“, was gerade zurückkam.
// Text behält sein ⌘Z. Editor und Whiteboard ebenso; Datenbanken nur für das, was jünger ist als der letzte Schritt hier.
import { BasedButton, BasedToast } from "@based/ui/astryx";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { overlayOpen } from "../shell/areaKeys.js";
import { fromClosingDialog, lastStep, nextRedo, onUndoFailed, redoNext, subscribeSteps, undoBusy, undoKey, undoNext } from "../shell/pageUndo.js";
import type { StoreClient } from "../worker/client.js";

const isText = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.matches("textarea, select, input:not([type=checkbox], [type=radio], [type=button])"));

/** Ein Bereich mit eigenem Undo, auch wenn gerade kein Textfeld den Fokus hat (Blockauswahl, Board). */
const ownUndo = (t: EventTarget | null) => t instanceof HTMLElement && t.closest(".bx2-editor, .wb-root, [data-own-undo]") !== null && !t.closest(".dbui-root");

/**
 * Eine Datenbank ist zu sehen und kommt mit ihrem eigenen Schritt vorher dran: beim Zurücknehmen, wenn er jünger ist,
 * beim Wiederholen, wenn er älter ist (das zuletzt Zurückgenommene ist das Älteste).
 */
const databaseFirst = (client: StoreClient, at: number, kind: "undo" | "redo") => {
  if (![...document.querySelectorAll<HTMLElement>(".dbui-root")].some((el) => el.getClientRects().length > 0)) return false;
  const own = client.pageStepAt(kind);
  return own !== undefined && (kind === "undo" ? own > at : own < at);
};

/** Sagt ein Bereich schon selbst, was aus dem Rückweg wurde (Mail: „Moved back“)? Ein stehender Name (CopyNote) tut das nicht. */
const areaSaysIt = () => document.querySelector('.based-toast:not([data-testid="trash-toast"], [data-testid="kept-name"], [hidden])') !== null;

export function PageUndo({ client, onOpenPage }: { client: StoreClient; onOpenPage: (id: string) => void }) {
  const step = useSyncExternalStore(subscribeSteps, lastStep);
  // Der Hinweis gehört zu einem neuen Schritt; nach 4 s geht er, ⌘Z bleibt möglich. Kommt nach einem Undo der Schritt
  // davor wieder zum Vorschein, meldet er sich nicht noch einmal.
  const [shown, setShown] = useState<number>();
  const [note, setNote] = useState<{ id: number; text: string }>();
  const newest = useRef(0);
  useEffect(() => { if (step && step.seq > newest.current) { newest.current = step.seq; setShown(step.seq); setNote(undefined); } }, [step]);
  const open = step?.text !== undefined && shown === step.seq;

  const say = useCallback((text: string) => setNote((n) => ({ id: (n?.id ?? 0) + 1, text })), []);
  // Erst im nächsten Bild: der Hinweis, in dem „Undo“ stand, geht gerade zu.
  useEffect(() => onUndoFailed(() => { requestAnimationFrame(() => { if (!areaSaysIt()) say("Couldn’t undo that."); }); }), [say]);
  const seen = useRef(open);
  seen.current = open;
  const undo = useCallback(async () => {
    const told = seen.current;
    setShown(undefined);
    setNote(undefined);
    const done = await undoNext(async (t) => {
      const ok = await (typeof t.undo === "function" ? t.undo() : client.command(t.undo));
      return !(typeof t.undo !== "function" && t.undo.op === "undoStep" && ok === false);
    });
    if (!done) return;
    const { step: t, result } = done;
    if (result === "changed") { say("Couldn’t undo. It has changed since."); return; }
    if (result === "failed") { if (!areaSaysIt()) say("Couldn’t undo that."); return; }
    if (t.reopen) onOpenPage(t.reopen);
    t.after?.();
    const what = t.text ?? t.label;
    if (!told && what && !areaSaysIt()) say(`Undone: ${what}`);
  }, [client, onOpenPage, say]);
  const redo = useCallback(async () => {
    setNote(undefined);
    await redoNext().catch(() => say("Couldn’t redo that."));
  }, [say]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = undoKey(e);
      if (!k || e.defaultPrevented || isText(e.target) || ownUndo(e.target)) return;
      const last = k === "undo" ? lastStep() : nextRedo();
      if (overlayOpen() && !(k === "undo" && fromClosingDialog(last))) return;
      if (!(last || undoBusy()) || (last && databaseFirst(client, last.at, k))) return;
      e.preventDefault();
      // Vor den Hörern der Bereiche und Datenbanken: sonst nähmen zwei dieselbe Taste.
      e.stopImmediatePropagation();
      // Gehalten: ein Schritt je Tastendruck, sonst liefen in einer Sekunde Änderungen aus mehreren Bereichen zurück.
      if (e.repeat) return;
      void (k === "undo" ? undo() : redo());
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [client, undo, redo]);

  const hide = useCallback(() => { setShown(undefined); setNote(undefined); }, []);
  return (
    <BasedToast key={note ? "note" + note.id : "step" + (shown ?? "")} open={open || !!note} onClose={hide} testID="trash-toast"
      {...(note ? {} : { action: <BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={() => void undo()} /> })}>
      {note?.text ?? step?.text ?? ""}
    </BasedToast>
  );
}
