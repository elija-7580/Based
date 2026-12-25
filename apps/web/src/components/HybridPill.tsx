// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Notion-Import in der Seitenleiste; Dialog und Bericht (NotionHybrid.tsx) laden erst mit dem Import-Dialog.
import { useSyncExternalStore } from "react";
import { hybridImport, type HybridStatus } from "../worker/notionHybridClient.js";

export const useHybridImport = (): HybridStatus => useSyncExternalStore(hybridImport.subscribe, hybridImport.getStatus, hybridImport.getStatus);

export const n = (x: number) => x.toLocaleString("en-US");
export const pages = (x: number) => `${n(x)} ${x === 1 ? "page" : "pages"}`;

/** Stand in der Seitenleiste, solange ein Import läuft, wartet oder etwas zu melden hat. Klick öffnet den Dialog. */
export function HybridImportPill({ onOpen }: { onOpen: () => void }) {
  const status = useHybridImport();
  if (status.k === "idle") return null;
  const p = status.progress;
  const content = status.structureReady && p?.phase === "content" && p.total > 0;
  const label = status.k === "running" || status.k === "stopping"
    ? content ? `Importing · ${n(p.done)} / ${n(p.total)}` : "Importing from Notion…"
    : status.k === "paused" ? `Import paused · ${pages(status.remaining)} left`
    : status.k === "error" ? "Import stopped" : "Import finished";
  const fraction = content ? p.done / p.total : status.k === "done" ? 1 : 0;
  return (
    <button type="button" className="hybrid-pill t-meta" data-testid="hybrid-pill" data-state={status.k} onClick={onOpen} title="Notion import — open details">
      <span className="hybrid-pill-label">{label}</span>
      {status.k === "running" || status.k === "stopping" ? <span className="hybrid-pill-bar" aria-hidden="true"><span style={{ width: `${Math.round(fraction * 100)}%` }} /></span> : null}
    </button>
  );
}
