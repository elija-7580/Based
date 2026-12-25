// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Lauf als Zeitachse (Multica-Abgleich, „Run timeline“): aus dem Transkript eines Laufs zwei Bahnen auf echter Uhr –
// „Model“ (das Modell denkt oder schreibt) und „Tools“ (ein Werkzeug läuft) – und die Schritte mit Uhrzeit und Dauer.
// Rein, ohne DOM. Braucht die Uhrzeit `at` an den Ereignissen (agentRunner stempelt sie seit 11. 12. 2026); ältere
// Transkripte ohne Zeiten liefern nur die Schritte.
import { resultLine } from "../agents/resultLine.js";
import type { StoredChatEvent } from "../events.js";

export type LaneKind = "model" | "tool";
export interface LaneBar { lane: LaneKind; startMs: number; endMs: number; label: string; ok?: boolean; running?: boolean; stepID?: string }
export interface RunStep {
  id: string;
  kind: "tool" | "text" | "thinking";
  label: string;
  /** Kurzinhalt: Eingabe des Werkzeugs oder Anfang des Textes. */
  detail: string;
  ok?: boolean;
  atMs?: number;
  durationMs?: number;
  running?: boolean;
}
export interface RunLanes {
  /** Zeitachse nur, wenn das Transkript Uhrzeiten hat. */
  timed: boolean;
  startMs: number;
  endMs: number;
  bars: LaneBar[];
  steps: RunStep[];
  /** „Model 12 s · Tools 30 s (4 calls)“. */
  totals: { modelMs: number; toolMs: number; calls: number; failed: number };
}

const at = (e: StoredChatEvent): number | undefined => (typeof (e as { at?: unknown }).at === "number" ? (e as { at: number }).at : undefined);
const short = (s: string, n = 120) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const inputText = (v: unknown): string => {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const first = ["title", "query", "text", "task", "name", "url", "path"].map((k) => o[k]).find((x) => typeof x === "string");
    if (typeof first === "string") return first;
    return JSON.stringify(v);
  }
  return typeof v === "string" ? v : "";
};

/** Bahnen und Schritte eines Laufs. `startMs`/`endMs` vom Lauf; ohne Ende gilt `nowMs` (läuft noch). */
export function runLanes(events: readonly StoredChatEvent[], o: { startMs: number; endMs?: number | undefined; nowMs: number }): RunLanes {
  const end = o.endMs ?? o.nowMs;
  const steps: RunStep[] = [];
  const bars: LaneBar[] = [];
  const results = new Map<string, { ok: boolean; atMs?: number }>();
  for (const e of events) if (e.type === "toolResult") { const t = at(e); results.set((e as { id: string }).id, { ok: !(e as { isError: boolean }).isError, ...(t !== undefined ? { atMs: t } : {}) }); }
  let timed = false;
  // Das Modell arbeitet vom Beginn (oder vom letzten Werkzeug-Ergebnis) bis zum nächsten fertigen Block oder Aufruf.
  let modelFrom = o.startMs;
  for (const e of events) {
    const t = at(e);
    if (e.type === "userMessage") { if (t !== undefined) modelFrom = t; continue; }
    if (t !== undefined) timed = true;
    if (e.type === "toolUse") {
      const u = e as { id: string; name: string; input: unknown };
      const r = results.get(u.id);
      const label = u.name.replace(/_/g, " ");
      const step: RunStep = { id: u.id, kind: "tool", label, detail: short(inputText(u.input)), ...(r ? { ok: r.ok } : { running: o.endMs === undefined }) };
      if (t !== undefined) {
        if (t > modelFrom) bars.push({ lane: "model", startMs: modelFrom, endMs: t, label: "Model" });
        const stop = r?.atMs ?? end;
        bars.push({ lane: "tool", startMs: t, endMs: Math.max(t, stop), label, ...(r ? { ok: r.ok } : { running: o.endMs === undefined }), stepID: u.id });
        step.atMs = t;
        step.durationMs = Math.max(0, stop - t);
        modelFrom = Math.max(t, stop);
      }
      steps.push(step);
    } else if (e.type === "text" || e.type === "thinking") {
      const text = (e as { text: string }).text.trim();
      if (!text) continue;
      const step: RunStep = { id: `${e.type}-${steps.length}`, kind: e.type, label: e.type === "text" ? "Wrote" : "Thought", detail: resultLine(text, 120) };
      if (t !== undefined) {
        if (t > modelFrom) bars.push({ lane: "model", startMs: modelFrom, endMs: t, label: step.label });
        step.atMs = t;
        step.durationMs = Math.max(0, t - modelFrom);
        modelFrom = t;
      }
      steps.push(step);
    }
  }
  if (timed && o.endMs === undefined && o.nowMs > modelFrom && !bars.some((b) => b.running)) bars.push({ lane: "model", startMs: modelFrom, endMs: o.nowMs, label: "Model", running: true });
  const sum = (lane: LaneKind) => bars.filter((b) => b.lane === lane).reduce((n, b) => n + (b.endMs - b.startMs), 0);
  const tools = steps.filter((s) => s.kind === "tool");
  return {
    timed, startMs: o.startMs, endMs: Math.max(end, ...bars.map((b) => b.endMs)), bars, steps,
    totals: { modelMs: sum("model"), toolMs: sum("tool"), calls: tools.length, failed: tools.filter((s) => s.ok === false).length },
  };
}
