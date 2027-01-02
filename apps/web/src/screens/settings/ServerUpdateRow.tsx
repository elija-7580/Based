// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Settings → Sync & server und → Updates: „Server version“ in der Mac-App. Nur mit eingerichtetem eigenen Server
// (docs/server-update.md); sonst steht hier nichts.
import { useEffect, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { askAndUpdate, canUpdate, checkText, serverUpdates, STEPS, versionText } from "../../desktop/serverUpdate.js";
import { Problem, Row, Value } from "./parts.js";

export function ServerUpdateRow() {
  const view = useSyncExternalStore(serverUpdates.subscribe, serverUpdates.get);
  useEffect(() => { void serverUpdates.refresh(); }, []);
  if (view.phase === "starting" || view.phase === "running") {
    const to = view.check?.offer;
    return <div data-testid="server-update"><div role="status">
      <Row label="Updating server" hint={`${view.phase === "running" && to ? `To the version from ${versionText(to.commit, to.date)}. ` : ""}The server is briefly away while it restarts. The update continues if you close Based.`}>
        <Value testID="server-update-step">{view.phase === "starting" ? "Sending the new version" : STEPS[view.step ?? ""] ?? STEPS.start}</Value>
      </Row>
    </div></div>;
  }
  const state = checkText(view);
  if (!state) return null;
  const checking = view.phase === "checking";
  return <div data-testid="server-update">
    <Row label="Server version" hint={state.text}>
      {state.problem ? <Problem>{state.problem}</Problem> : null}
      {canUpdate(view) ? <BasedButton label="Update server…" disabled={checking} onClick={() => void askAndUpdate()} />
        : <BasedButton label="Check again" variant="ghost" busy={checking} onClick={() => void serverUpdates.refresh()} />}
    </Row>
  </div>;
}
