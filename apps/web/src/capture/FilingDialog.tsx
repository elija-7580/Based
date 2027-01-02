// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Runde 2 (22. 12. 2026): Die Ablage für Ideen ließ sich nur unter Settings → Connect AI apps einrichten.
// Derselbe Dialog geht jetzt auch dort auf, wo Ideen landen (Eingang) und über ⌘K („Set up idea filing“).
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { workspaceAPI } from "../home/BackgroundWork.js";
import { routeToHash } from "../shell/router.js";
import { syncConfig } from "../shell/storage.js";
import { VoiceModel } from "../desktop/IdeaFiling.js";
import type { StoreClient } from "../worker/client.js";
import { ideaFiling } from "./filingOpen.js";
import { Filing, ideaRoute, type IdeaRule } from "./filing.js";

export { ideaFiling };

export function IdeaFilingHost({ client, onClose }: { client: StoreClient; onClose: () => void }) {
  const open = useSyncExternalStore(ideaFiling.subscribe, ideaFiling.get);
  if (!open) return null;
  return <BasedDialog open onClose={onClose} title="File ideas automatically" testID="idea-filing">
    <div className="idea-settings"><Filing client={client} back={onClose}
      onServer={() => { onClose(); window.location.hash = routeToHash({ name: "settings", page: "sync" }); }} /><VoiceModel /></div>
  </BasedDialog>;
}

/**
 * An einer Idee im Eingang: sagt, dass keine Ablage eingerichtet ist, und führt zum Dialog.
 * Erscheint nur ohne Server oder mit ausgeschalteter Regel; ist der Server gerade nicht erreichbar, bleibt es still.
 */
export function FilingHint() {
  const target = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const open = useSyncExternalStore(ideaFiling.subscribe, ideaFiling.get);
  const [off, setOff] = useState(!target);
  useEffect(() => {
    if (!target) return setOff(true);
    if (open) return;
    const controller = new AbortController();
    void workspaceAPI<IdeaRule>(target, ideaRoute, undefined, controller.signal).then(
      (rule) => { if (!controller.signal.aborted) setOff(rule.enabled !== true); },
      () => { if (!controller.signal.aborted) setOff(false); });
    return () => controller.abort();
  }, [target, open]);
  if (!off) return null;
  return <div className="inbox-idea" data-testid="inbox-filing-hint">
    <span className="t-desc">Automatic filing is off.</span>
    <BasedButton label="Set up filing" onClick={ideaFiling.open} />
  </div>;
}
