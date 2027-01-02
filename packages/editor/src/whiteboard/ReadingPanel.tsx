// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: „Read handwriting“. Erst steht da, welches Modell das Bild bekäme; gesendet wird mit „Read“. Danach zeigt
// „Reads as“ den Text, und erst „Convert to text“ tauscht die Tinte dagegen. Steht an der Stelle des Lasso-Menüs. Hat sich
// die Zeichnung inzwischen geändert, wird nichts getauscht, aber der Text bleibt da und lässt sich kopieren.
import { BasedButton, BasedSelectionPanel, type BasedSelectionPanelProps } from "@based/ui/astryx";
import { useSyncExternalStore, type ReactNode } from "react";
import { serverSays, UNREADABLE } from "../handwriting/reader.js";
import type { InkReading, ReadingState } from "../handwriting/reading.js";

function said(s: ReadingState, changed: boolean): string {
  if (changed && s.step === "done") return "The drawing has changed since it was read, so the text cannot replace it. You can copy the text.";
  switch (s.step) {
    case "checking": return "Checking which model can read this…";
    case "blocked": return s.reason;
    case "ready": return s.local ? `${s.model} reads the selected strokes on this device.` : s.server ? `Based sends a picture of the selected strokes to your Based server. ${serverSays(s.model)}` : `Based sends a picture of the selected strokes to ${s.model}.`;
    case "reading": return `${s.model} is reading…`;
    case "done": return s.unclear ? `Reads as · ${UNREADABLE} marks what ${s.model} could not read` : "Reads as";
    case "empty": return `${s.model} found no handwriting in this selection.`;
    case "failed": return s.message;
  }
}

export interface ReadingPanelProps {
  reading: InkReading;
  at: BasedSelectionPanelProps["at"];
  /** Die gelesenen Striche liegen nicht mehr so da. */
  changed: boolean;
  onConvert: (text: string) => void;
  onCopy: (text: string) => void;
  /** Die Auswahl, wie sie jetzt ist, von vorn lesen; ohne Striche nicht. */
  onReadAgain?: (() => void) | undefined;
  onClose: () => void;
}

export function ReadingPanel({ reading, at, changed, onConvert, onCopy, onReadAgain, onClose }: ReadingPanelProps) {
  const s = useSyncExternalStore(reading.subscribe, reading.snapshot);
  const fresh = onReadAgain && <BasedButton label="Read again" variant="ghost" onClick={onReadAgain} />;
  const again = changed ? fresh : <BasedButton label="Try again" variant="ghost" onClick={() => void reading.start()} />;
  const text = s.step === "done" ? s.text : "";
  const actions: Record<ReadingState["step"], ReactNode> = {
    checking: null, blocked: null,
    ready: <BasedButton label="Read" variant="secondary" onClick={() => void reading.start()} />,
    reading: <BasedButton label="Stop" variant="ghost" onClick={() => void reading.cancel()} />,
    done: <>{changed ? <BasedButton label="Copy text" variant="secondary" onClick={() => onCopy(text)} /> : <BasedButton label="Convert to text" variant="secondary" onClick={() => onConvert(text)} />}{again}</>,
    empty: again, failed: again,
  };
  return (
    <BasedSelectionPanel label="Read handwriting" note={said(s, changed)} step={changed && s.step === "done" ? "changed" : s.step} at={at} onClose={onClose} testID="board-reading"
      text={s.step === "done" ? { label: "Recognized text", value: text } : undefined}
      actions={<>{actions[s.step]}<BasedButton label={s.step === "done" && !changed ? "Keep drawing" : "Close"} variant="ghost" onClick={onClose} /></>} />
  );
}
