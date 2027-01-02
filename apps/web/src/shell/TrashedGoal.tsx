// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #1048: Ein Ziel aus der Suche, dessen Seite im Papierkorb liegt. Gefragt wird wie im Einstieg (screens/trashedGoal.ts);
// Cancel lässt alles, wie es ist.
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { useRef, useState } from "react";
import { TRASHED_TITLE, TRASHED_WAYS, trashedText } from "../screens/trashedGoal.js";
import type { TrashedGoal as TrashedChoice } from "../worker/firstGoalList.js";
import "./trashedGoal.css";

interface TrashedGoalProps {
  /** Titel der Seite im Papierkorb. */
  title: string;
  /** Legt an oder holt zurück. Scheitert es, steht der Grund im Dialog und beide Wege bleiben. */
  onChoose: (choice: TrashedChoice) => Promise<void>;
  onClose: () => void;
}

export function TrashedGoal({ title, onChoose, onClose }: TrashedGoalProps) {
  const [busy, setBusy] = useState<TrashedChoice>();
  const [error, setError] = useState("");
  // Der zweite Klick kommt vor dem nächsten Zeichnen: die Sperre darf nicht auf den Zustand warten.
  const sent = useRef(false);

  const choose = async (choice: TrashedChoice): Promise<void> => {
    if (sent.current) return;
    sent.current = true;
    setError("");
    setBusy(choice);
    try {
      await onChoose(choice);
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : "Couldn’t open this. Try again.");
      sent.current = false;
      setBusy(undefined);
    }
  };

  return (
    <BasedDialog open title={TRASHED_TITLE} onClose={onClose} busy={!!busy} testID="trashed-goal"
      actions={<>
        <BasedButton label="Cancel" variant="ghost" disabled={!!busy} onClick={onClose} />
        {[...TRASHED_WAYS].reverse().map((way) => (
          <BasedButton key={way.id} label={way.title} variant={way.id === "restore" ? "primary" : "secondary"}
            busy={busy === way.id} disabled={!!busy} onClick={() => void choose(way.id)} />
        ))}
      </>}>
      <p className="trashed-goal-text">{trashedText(title)}</p>
      {TRASHED_WAYS.map((way) => <p key={way.id} className="t-desc">{way.title}: {way.detail}</p>)}
      {error ? <p className="t-desc" role="alert">{error}</p> : null}
    </BasedDialog>
  );
}
