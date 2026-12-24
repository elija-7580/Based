// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Runde 2 (22. 12. 2026): Die Ablage für Ideen ließ sich nur unter Settings → Connect AI apps einrichten.
// Derselbe Dialog geht jetzt auch dort auf, wo Ideen landen (Eingang) und über ⌘K („Set up idea filing“).
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { workspaceAPI } from "../home/BackgroundWork.js";
import { syncConfig } from "../shell/storage.js";
import { VoiceModel } from "../desktop/IdeaFiling.js";
import type { StoreClient } from "../worker/client.js";
import { Filing, ideaRoute, type IdeaRule } from "./filing.js";

let shown = false;
const listeners = new Set<() => void>();
const set = (next: boolean) => { if (shown !== next) { shown = next; for (const l of listeners) l(); } };

/** Den Dialog „Idea filing“ von überall öffnen; `IdeaFilingHost` in der Hülle zeigt ihn. */
export const ideaFiling = {
  open: () => set(true),
  close: () => set(false),
  get: () => shown,
  subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

export function IdeaFilingHost({ client }: { client: StoreClient }) {
  const open = useSyncExternalStore(ideaFiling.subscribe, ideaFiling.get);
  if (!open) return null;
  return <BasedDialog open onClose={ideaFiling.close} title="File ideas automatically" testID="idea-filing">
    <div className="idea-settings"><Filing client={client} back={ideaFiling.close} /><VoiceModel /></div>
  </BasedDialog>;
}

/**
 * An einer Idee im Eingang: sagt, dass sie dort bleibt, solange keine Ablage eingerichtet ist, und führt zum Dialog.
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
  return <p className="t-desc" data-testid="inbox-filing-hint">
    Ideas stay in the Inbox until filing is set up. Then an agent works each one out and files it on the page you choose.{" "}
    <BasedButton label="Set up filing" variant="ghost" onClick={ideaFiling.open} />
  </p>;
}
