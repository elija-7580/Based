// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: „Read handwriting“. Erst steht da, welches Modell das Bild bekäme; gesendet wird mit „Read“. Danach zeigt
// „Reads as“ den Text, und erst „Convert to text“ tauscht die Tinte dagegen. Steht an der Stelle des Lasso-Menüs.
import { BasedButton, BasedSelectionPanel, type BasedSelectionPanelProps } from "@based/ui/astryx";
import { useSyncExternalStore, type ReactNode } from "react";
import { UNREADABLE } from "../handwriting/reader.js";
import type { InkReading, ReadingState } from "../handwriting/reading.js";

function said(s: ReadingState): string {
  switch (s.step) {
    case "checking": return "Checking which model can read this…";
    case "blocked": return s.reason;
    case "ready": return s.local ? `${s.model} reads the selected strokes on this device.` : `Based sends a picture of the selected strokes to ${s.model}.`;
    case "reading": return `${s.model} is reading…`;
    case "done": return s.unclear ? `Reads as · ${UNREADABLE} marks what ${s.model} could not read` : "Reads as";
    case "empty": return `${s.model} found no handwriting in this selection.`;
    case "failed": return s.message;
  }
}

export function ReadingPanel({ reading, at, onConvert, onClose }: { reading: InkReading; at: BasedSelectionPanelProps["at"]; onConvert: (text: string) => void; onClose: () => void }) {
  const s = useSyncExternalStore(reading.subscribe, reading.snapshot);
  const again = <BasedButton label="Try again" variant="ghost" onClick={() => void reading.start()} />;
  const actions: Record<ReadingState["step"], ReactNode> = {
    checking: null, blocked: null,
    ready: <BasedButton label="Read" variant="secondary" onClick={() => void reading.start()} />,
    reading: <BasedButton label="Stop" variant="ghost" onClick={() => void reading.cancel()} />,
    done: <><BasedButton label="Convert to text" variant="secondary" onClick={() => { if (s.step === "done") onConvert(s.text); }} />{again}</>,
    empty: again, failed: again,
  };
  return (
    <BasedSelectionPanel label="Read handwriting" note={said(s)} step={s.step} at={at} onClose={onClose} testID="board-reading"
      text={s.step === "done" ? { label: "Recognized text", value: s.text } : undefined}
      actions={<>{actions[s.step]}<BasedButton label={s.step === "done" ? "Keep drawing" : "Close"} variant="ghost" onClick={onClose} /></>} />
  );
}
