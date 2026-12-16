// BSD-243 Teil 3b: Laufen Zeitpläne auch bei geschlossener App? Der Server meldet es in /sync/v2/info
// (agents.runsOnServer, BSD-243 Teil 3a). Ohne Server: nur bei offener App.
// Etappe 2b (12.12.2026): Die Oberfläche liest dieselbe Quelle wie die Laufzeit (chat/serverRuntime.ts), damit die
// Einstellungen nie „läuft auf dem Server“ sagen, während die App die Läufe selbst ausführt (oder umgekehrt).
import { useEffect, useSyncExternalStore } from "react";
import { runsOnServer, serverRuntime } from "../chat/serverRuntime.js";

export type ServerRuns = "none" | "app-only" | "server";

/** Text unter „Schedules“ in den Einstellungen. */
export function scheduleHint(s: ServerRuns | undefined): string {
  if (s === "server") return "Schedules, routines and agents run on your server, so they also start when Based is closed. Steps that need your approval wait for your answer.";
  if (s === "app-only") return "Scheduled runs start while Based is open in this browser or app. Sign in to a plan or add a key on your server (Connections → AI models) and they run there, also when Based is closed.";
  return "Scheduled runs start while Based is open in this browser or app.";
}

/** /sync/v2/info des verbundenen Servers lesen. */
export async function fetchServerRuns(cfg: { url: string; token: string } | undefined, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<ServerRuns> {
  if (!cfg?.url) return "none";
  try {
    const r = await fetcher(`${cfg.url.replace(/\/+$/, "")}/sync/v2/info`, { headers: { Authorization: `Bearer ${cfg.token}` } });
    if (!r.ok) return "none";
    const v = (await r.json()) as { agents?: { runsOnServer?: unknown } };
    return v.agents?.runsOnServer === true ? "server" : "app-only";
  } catch {
    return "none";
  }
}

export function useServerRuns(): ServerRuns | undefined {
  const rt = serverRuntime();
  const s = useSyncExternalStore(rt.subscribe, rt.getState);
  useEffect(() => { void rt.refresh(); }, [rt]);
  if (s.checkedAt === undefined) return undefined;
  return runsOnServer(s) ? "server" : s.reachable ? "app-only" : "none";
}
