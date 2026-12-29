// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abo-Verbrauch (12.12.2026, Vorbild Orca „Usage tracking“): wie viel vom Claude- und ChatGPT-Abo auf dem verbundenen
// based-server verbraucht ist. Der Server liest es (apps/server/src/plan-usage.ts) und meldet nur Prozente und Zeiten
// unter `GET /agents/v1/usage`. Ab 80 % warnt der Bereich Agents, damit Hintergrund-Läufe nicht still ins Limit laufen.
import { useEffect, useSyncExternalStore } from "react";
import { aiConfig } from "../chat/aiConfig.js";
import { clock } from "../home/hooks.js";

export interface UsageWindow { label: string; usedPercent: number; resetsAt?: number | undefined }
export interface PlanUsage {
  id: "claude" | "chatgpt";
  name: string;
  state: "ok" | "signedOut" | "expired" | "error";
  windows: UsageWindow[];
  note?: string | undefined;
  plan?: string | undefined;
  /** Die letzte Abfrage ist gescheitert: das ist der Stand davor. */
  stale?: boolean | undefined;
}

/** Ab hier warnt Based (wie Orca). */
export const USAGE_WARN = 80;

export interface UsageWarning { id: PlanUsage["id"]; name: string; window: UsageWindow; stale?: boolean | undefined }

/** Fenster ab 80 %, das vollste zuerst; je Abo nur das vollste. */
export function usageWarnings(list: readonly PlanUsage[]): UsageWarning[] {
  const out: UsageWarning[] = [];
  for (const p of list) {
    if (p.state !== "ok") continue;
    const top = [...p.windows].sort((a, b) => b.usedPercent - a.usedPercent)[0];
    if (top && top.usedPercent >= USAGE_WARN) out.push({ id: p.id, name: p.name, window: top, ...(p.stale ? { stale: true } : {}) });
  }
  return out.sort((a, b) => b.window.usedPercent - a.window.usedPercent);
}

/** „resets 14:00“ heute, sonst „resets Mon 08:00“. */
export function resetText(resetsAt: number | undefined, nowMs: number): string {
  if (resetsAt === undefined) return "";
  const d = new Date(resetsAt);
  const time = clock(resetsAt);
  if (resetsAt - nowMs < 86_400_000 && d.getDate() === new Date(nowMs).getDate()) return `resets ${time}`;
  return `resets ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${time}`;
}

/** „84 % of the 5-hour limit used“. */
export function warningText(w: UsageWarning, nowMs: number): string {
  const label = w.window.label === "5 hours" ? "5-hour limit" : w.window.label === "Week" ? "weekly limit" : `${w.window.label.toLowerCase()} limit`;
  const reset = resetText(w.window.resetsAt, nowMs);
  return `${w.name}: ${Math.round(w.window.usedPercent)} % of the ${label} used${reset ? ` · ${reset}` : ""}${w.stale ? " · last known" : ""}`;
}

type Server = { url: string; token: string } | undefined;

/** Fragt den Server höchstens alle 5 Minuten, solange jemand zuschaut. */
export function planUsageStore(o: { server?: () => Server; fetch?: typeof fetch; every?: number } = {}) {
  const server = o.server ?? (() => aiConfig().codingClient()?.opts);
  let list: PlanUsage[] = [];
  let asked = 0;
  /** Von welchem Server `list` stammt: der Stand eines anderen Kontos bleibt nicht stehen. */
  let from = "";
  let timer: ReturnType<typeof setInterval> | undefined;
  const listeners = new Set<() => void>();
  const set = (next: PlanUsage[]) => { list = next; for (const f of listeners) f(); };
  const refresh = async () => {
    const s = server();
    const mine = ++asked;
    const who = s ? s.url + "\n" + s.token : "";
    if (who !== from) { from = who; if (list.length) set([]); }
    if (!s) { if (list.length) set([]); return; }
    const next = await (o.fetch ?? fetch)(`${s.url.replace(/\/+$/, "")}/agents/v1/usage`, { headers: { Authorization: `Bearer ${s.token}` } })
      .then(async (r) => (r.ok ? ((await r.json()) as { usage?: PlanUsage[] }).usage ?? [] : undefined))
      .catch(() => undefined);
    if (mine !== asked) return;
    // Gescheitert: Warnung und Balken bleiben als letzter Stand stehen, statt still zu verschwinden (Astra Runde 2, E5-031).
    if (Array.isArray(next)) set(next);
    else if (list.length) set(list.map((p) => ({ ...p, stale: true })));
  };
  return {
    get: () => list,
    refresh,
    subscribe(f: () => void) {
      listeners.add(f);
      if (listeners.size === 1) { void refresh(); timer = setInterval(() => void refresh(), o.every ?? 300_000); }
      return () => { listeners.delete(f); if (!listeners.size && timer) { clearInterval(timer); timer = undefined; } };
    },
  };
}

let shared: ReturnType<typeof planUsageStore> | undefined;
/** Test-Haken: `globalThis.__basedPlanUsage` ersetzt die Antwort des Servers (Playwright ohne Server). */
const fake = () => (globalThis as { __basedPlanUsage?: PlanUsage[] }).__basedPlanUsage;

/** Jetzt noch einmal fragen („Check again“ an einem alten Stand). */
export const refreshPlanUsage = () => { void shared?.refresh(); };

export function usePlanUsage(): readonly PlanUsage[] {
  shared ??= planUsageStore({
    server: () => (fake() ? { url: "fake", token: "" } : aiConfig().codingClient()?.opts),
    fetch: (async (url: string, init?: RequestInit) => (fake() ? new Response(JSON.stringify({ usage: fake() })) : fetch(url, init))) as typeof fetch,
  });
  const list = useSyncExternalStore(shared.subscribe, shared.get, shared.get);
  useEffect(() => { void shared?.refresh(); }, []);
  return list;
}
