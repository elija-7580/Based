// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Settings → Sync & server und → Updates: „Server version“ in der Mac-App. Nur mit eingerichtetem eigenen Server
// (docs/server-update.md); sonst steht hier nichts.
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { checkForUpdates } from "../../desktop.js";
import { askAndUpdate, canUpdate, type ServerUpdateView, serverUpdates, setUp } from "../../desktop/serverUpdate.js";
import { checkText, needsApp, STEPS, versionText } from "../../desktop/serverUpdateText.js";
import { Problem, Row, Value } from "./parts.js";

/** So lange blendet ein Dialog aus; erst danach steht fest, ob der Fokus noch irgendwo ist. */
const DIALOG_GONE_MS = 350;

/** Der Knopf unter dem Fokus verschwindet, wenn das Update beginnt oder endet: dann nimmt ihn die Zeile. */
function useKeepFocus(moved: number) {
  const row = useRef<HTMLDivElement>(null), seen = useRef(moved);
  useEffect(() => {
    if (seen.current === moved) return;
    const timer = setTimeout(() => {
      seen.current = moved;
      const at = document.activeElement;
      // Auf der Seite oder auf der ganzen Ansicht (Auffangstelle in shell/arrowNav.ts) ist er verloren.
      if ((!at || at.contains(row.current)) && !document.querySelector("dialog[open]")) row.current?.focus();
    }, DIALOG_GONE_MS);
    return () => clearTimeout(timer);
  }, [moved]);
  return row;
}

function progressHint({ phase, step, check }: ServerUpdateView): string {
  if (phase === "starting") return "Keep Based open until the new version is sent.";
  if (step === "wait") return "Based shows the result as soon as the server answers.";
  const to = check?.offer;
  return [
    to ? `To the version from ${versionText(to.commit, to.date)}.` : "",
    step === "build" ? "This step can take several minutes." : "The server is briefly away while it restarts.",
    "The update continues if you close Based.",
  ].filter(Boolean).join(" ");
}

function content(view: ServerUpdateView): ReactNode {
  if (view.phase === "starting" || view.phase === "running") {
    return <div role="status">
      <Row label="Updating server" hint={progressHint(view)}>
        <Value testID="server-update-step">{view.phase === "starting" ? "Sending the new version" : STEPS[view.step ?? ""] ?? STEPS.start}</Value>
      </Row>
    </div>;
  }
  // Ist ein Server eingerichtet, steht die Zeile sofort da: sonst schöbe die Antwort alles darunter weg.
  const state = checkText(view) ?? (!view.check && setUp() ? { text: "Checking…" } : undefined);
  if (!state) return null;
  const checking = view.phase === "checking" || !view.check;
  return <Row label="Server version" hint={state.text}>
    {state.problem ? <Problem>{state.problem}</Problem> : null}
    {canUpdate(view) ? <BasedButton label="Update server…" disabled={checking} onClick={() => void askAndUpdate()} />
      : needsApp(view) ? <BasedButton label="Update Based…" disabled={checking} onClick={() => void checkForUpdates({ interactive: true })} />
        : <BasedButton label="Check again" variant="ghost" busy={checking} onClick={() => void serverUpdates.refresh()} />}
  </Row>;
}

export function ServerUpdateRow() {
  const view = useSyncExternalStore(serverUpdates.subscribe, serverUpdates.get);
  useEffect(() => { void serverUpdates.refresh(); }, []);
  const row = useKeepFocus(view.moved);
  const shown = content(view);
  return shown ? <div ref={row} tabIndex={-1} role="group" aria-label="Server update" data-testid="server-update">{shown}</div> : null;
}
