// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der eine Satz unter einem eingereihten Lauf: warum er noch nicht läuft (runWait.ts). Dieselbe Zeile in der Vorschau
// unter Agents, auf der Lauf-Seite und auf Home.
import type { RunData } from "@based/brain";
import { useEffect, useSyncExternalStore } from "react";
import { serverRuntime } from "../chat/serverRuntime.js";
import { syncConfig } from "../shell/storage.js";
import { runsHere } from "../tasks/runtime.js";
import { waitReason } from "./waitReason.js";

export function RunWait({ run, now, running }: { run: RunData; now: number; running?: number }) {
  const rt = serverRuntime();
  const s = useSyncExternalStore(rt.subscribe, rt.getState);
  const queued = run.status === "queued";
  // Sonst fragt die App den Server nur alle fünf Minuten. Wartet ein Lauf, soll die Auskunft frisch sein.
  useEffect(() => {
    if (!queued || !syncConfig.get()) return;
    void rt.refresh();
    const timer = setInterval(() => void rt.refresh(), 20_000);
    return () => clearInterval(timer);
  }, [rt, queued]);
  const text = waitReason(run, now, {
    server: { configured: !!syncConfig.get(), checked: s.checkedAt !== undefined, reachable: s.reachable, executes: s.executes, ready: s.ready },
    here: runsHere(run),
    ...(running !== undefined ? { running } : {}),
  });
  if (!queued && run.placement && run.deviceID) return <p className="t-desc run-wait">Assigned to {run.deviceID}. At assignment: {run.placement.reason}</p>;
  return text ? <p className="t-desc run-wait" role="status" data-testid="run-wait">{text}</p> : null;
}
