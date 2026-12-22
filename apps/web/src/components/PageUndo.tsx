// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-619: Hinweis „Moved to Trash · Undo“ nach dem Löschen oder Verschieben einer Seite (BasedToast, 4 s) und ⌘Z
// außerhalb eines Textfelds: nimmt den letzten Schritt an Seiten zurück (shell/pageUndo.ts) und öffnet die Seite wieder,
// die beim Löschen offen war.
// Editor, Datenbank-Ansichten und Whiteboard haben ihr eigenes ⌘Z – sie behandeln die Taste vorher (defaultPrevented).
import { BasedButton, BasedToast } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { lastStep, subscribeSteps, takeStep } from "../shell/pageUndo.js";
import type { StoreClient } from "../worker/client.js";

function inTextOrOwnUndo(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement || t instanceof HTMLSelectElement) return true;
  // Bereiche mit eigenem Undo, auch wenn gerade kein Textfeld den Fokus hat (Blockauswahl, Tabelle, Board)
  return t.closest(".bx2-editor, .shell-database, .wb-root, [data-own-undo]") !== null;
}

export function PageUndo({ client, onOpenPage }: { client: StoreClient; onOpenPage: (id: string) => void }) {
  const step = useSyncExternalStore(subscribeSteps, lastStep);
  // Der Hinweis gehört zu einem neuen Schritt; nach 4 s geht er, ⌘Z bleibt möglich. Kommt nach einem Undo der Schritt
  // davor wieder zum Vorschein, meldet er sich nicht noch einmal.
  const [shown, setShown] = useState<number>();
  const newest = useRef(0);
  useEffect(() => { if (step && step.seq > newest.current) { newest.current = step.seq; setShown(step.seq); } }, [step]);

  const undo = useCallback(() => {
    const t = takeStep();
    setShown(undefined);
    if (!t) return;
    void (typeof t.undo === "function" ? t.undo() : client.command(t.undo)).then(() => { if (t.reopen) onOpenPage(t.reopen); t.after?.(); }, () => undefined);
  }, [client, onOpenPage]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      if (!lastStep() || inTextOrOwnUndo(e.target)) return;
      e.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  const hide = useCallback(() => setShown(undefined), []);
  const open = step?.text !== undefined && shown === step.seq;
  return (
    <BasedToast open={open} onClose={hide} testID="trash-toast"
      action={<BasedButton label="Undo" variant="ghost" onClick={undo} />}>
      {step?.text ?? ""}
    </BasedToast>
  );
}
