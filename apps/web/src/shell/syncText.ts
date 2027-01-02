// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Sync-Zustand in Worten – eine Stelle für Einstellungen → Sync, die Karte an der Seitenleiste und Diagnostics.
// Der Worker meldet, was das Protokoll sagt („HTTP 401 on sync/v2/push: {…}“, „Synced · live (protocol v3)“); Menschen
// bekommen daraus einen Satz. Roh steht es weiter im Bericht („Copy report“) und im Log.
import type { StatusInfo, SyncConfig, SyncState } from "../worker/protocol.js";

export const SYNC_LABEL: Record<SyncState, string> = {
  starting: "Opening…",
  local: "On this device",
  syncing: "Syncing…",
  synced: "Synced",
  offline: "Offline",
  error: "Sync error",
  readonly: "Read-only",
  memory: "Not saved",
};

/** Läuft ein Server-Update dieser App (desktop/serverUpdate.ts)? Wert: „Zeit|alter Commit|neuer Commit|sein Datum|Schritt|…“. */
export const SERVER_UPDATE_KEY = "based.serverUpdate";
export const SERVER_UPDATE_MAX_MS = 3_600_000;
/** Schritt, solange der neue Stand noch übertragen wird: Am Server hat sich nichts geändert, und die App muss offen bleiben. */
export const SERVER_UPDATE_SENDING = "sending";
export const serverUpdateIs = (sending: boolean): boolean => {
  const mark = (globalThis.localStorage?.getItem(SERVER_UPDATE_KEY) ?? "").split("|");
  return (mark[4] === SERVER_UPDATE_SENDING) === sending && Date.now() - Number(mark[0]) < SERVER_UPDATE_MAX_MS;
};
type Shown = Pick<StatusInfo, "state" | "detail">;

/** Der Server startet wegen des Updates neu: keine Antwort (oder 5xx vom Webserver davor) ist dann kein Fehler. */
export function serverRestarting(status: Shown): boolean {
  if (status.state !== "offline" && !/^HTTP 5/.test(status.state === "error" ? status.detail ?? "" : "")) return false;
  return serverUpdateIs(false);
}
export const syncLabel = (status: Shown): string => (serverRestarting(status) ? "Server updating" : SYNC_LABEL[status.state]);

export const TOKEN_REFUSED = "The server doesn’t accept this device’s token.";
export const NO_BASED_SERVER = "There is no Based server at this address.";

/** Zweiter Teil des Zustands; leer, wenn das Label schon alles sagt. */
export function syncProblem(status: Pick<StatusInfo, "state" | "detail">): string | undefined {
  const detail = status.detail;
  if (!detail) return undefined;
  if (status.state === "synced") {
    // Wortlaut aus packages/sync/src/client.ts (`syncedButWaiting`, `SYNCED_BUT_INCOMPLETE`); der Test hält beides zusammen.
    const waiting = /(\d+) changes? not on the server yet/.exec(detail)?.[1];
    if (waiting) return waiting === "1" ? "1 change isn’t on the server yet." : `${waiting} changes aren’t on the server yet.`;
    return detail.includes("some changes from the server can't be read yet") ? "Some changes from the server can’t be read yet. Updating Based may help." : undefined;
  }
  if (serverRestarting(status)) return "Your changes are sent when it’s back.";
  const http = /^HTTP (\d{3})\b/.exec(detail)?.[1];
  if (http === "401" || http === "403") return TOKEN_REFUSED;
  if (http === "404") return NO_BASED_SERVER;
  if (/^HTTP 409 on sync\/v2\/info(?:$|:)/.test(detail)) return "This server needs a newer sync format. Your changes stay on this device.";
  if (http) return `The server reported a problem (HTTP ${http}).`;
  // „Failed to fetch“, „Load failed“, „NetworkError …“: je Browser ein anderer Satz für dasselbe
  if (status.state === "offline" && !detail.includes(" · ")) return "Can’t reach the server. Changes are sent when it’s back.";
  return detail;
}

export function syncText(status: Pick<StatusInfo, "state" | "detail">): string {
  const problem = syncProblem(status);
  return problem ? `${syncLabel(status)} · ${problem}` : syncLabel(status);
}

/** Was am Fuß der Leiste steht, weil etwas nicht stimmt oder Arbeit verloren gehen kann. Leer, solange alles normal läuft. */
export function syncConcern(status: Pick<StatusInfo, "state" | "sync" | "unsent" | "detail" | "clockSkew" | "storageWarnings">, guest = false): string | undefined {
  const { state } = status;
  // Beim Gast liegt nie etwas auf dem Gerät. Ohne Leitung wäre Geschriebenes mit dem Fenster weg, und iOS fragt beim
  // Schließen nicht nach: dann steht es hier.
  if (guest && status.unsent && (status.sync === "offline" || status.sync === "error")) return "Not sent yet";
  if (state === "offline" || state === "error" || state === "readonly" || (state === "memory" && !guest)) return syncLabel(status);
  if (guest) return undefined;
  if (state === "synced" && syncProblem(status)) return "Sync incomplete";
  if (status.storageWarnings?.length) return "Storage warning";
  return status.clockSkew ? "Check clock" : undefined;
}

/**
 * Lehnt der Server diese Verbindung endgültig ab? Beim ersten Verbinden in den Einstellungen: eine Verbindung mit
 * falschem Token oder falscher Adresse soll nicht als „verbunden“ stehen bleiben. Nicht erreichbar ist keine Ablehnung –
 * das ist „Offline“ und kommt von selbst zurück.
 */
export async function connectionRefused(config: SyncConfig, request: typeof fetch = fetch): Promise<string | undefined> {
  const r = await request(config.url + "/sync/v2/info", {
    headers: { Authorization: "Bearer " + config.token }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(10000),
  }).catch(() => undefined);
  if (!r) return undefined;
  if (r.status === 401 || r.status === 403) return "Access denied. Check your device token.";
  if (r.status === 404 || (r.ok && !/json/i.test(r.headers.get("content-type") ?? "json"))) return NO_BASED_SERVER + " Check the address.";
  return undefined;
}
