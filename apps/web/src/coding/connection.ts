// BSD-251: Verbindung für Coding-Agenten und den CLI-Verlauf (Claude Code, Codex). In der Desktop-App reicht der
// lokale Server (Einstellungen → Sync & server → Local server) – unabhängig davon, womit die App synchronisiert.
// Sonst gilt der verbundene based-server (`--coding-root`).
import { useEffect, useState, useSyncExternalStore } from "react";
import { localServer, type LocalServerStatus } from "../desktop/localServer.js";
import { syncConfig } from "../shell/storage.js";
import { CodingModel } from "./model.js";

export interface CodingConnection { url: string; token: string; source: "local" | "server" }

/** Der lokale Server dieses Rechners geht vor (dort liegen die Gespräche der CLIs), sonst der Sync-Server. */
export function pickConnection(local: { url: string; token: string } | undefined, sync: { url: string; token: string } | undefined): CodingConnection | undefined {
  if (local?.url) return { url: local.url, token: local.token, source: "local" };
  if (sync?.url) return { url: sync.url, token: sync.token, source: "server" };
  return undefined;
}

/** Zugang zum lokalen Server, wie er zu `url` geholt wurde; ohne `config`: er ließ sich nicht holen. */
export interface LocalAccess { url: string | undefined; config: { url: string; token: string } | undefined }

/**
 * Solange der lokale Server anläuft oder sein Token noch geholt wird, gibt es keine Verbindung. Der Sync-Server als
 * Ersatz für diesen Moment bekäme sonst Befehle, die für diesen Rechner gedacht sind.
 */
export function chooseConnection(local: { status: LocalServerStatus; url: string | undefined }, access: LocalAccess | undefined, sync: { url: string; token: string } | undefined): { connection: CodingConnection | undefined; pending: boolean } {
  const known = local.status === "running" && access?.url === local.url ? access : undefined;
  if (local.status === "starting" || (local.status === "running" && !known)) return { connection: undefined, pending: true };
  return { connection: pickConnection(known?.config, sync), pending: false };
}

let shared: { key: string; model: CodingModel } | undefined;
/** Ein Modell je Server-Verbindung (bleibt beim Wechsel zwischen Chat und Coding erhalten). */
export function codingModelFor(c: { url: string; token: string }): CodingModel {
  const key = `${c.url}\n${c.token}`;
  if (shared?.key !== key) {
    shared?.model.stop();
    shared = { key, model: new CodingModel({ url: c.url, token: c.token }) };
  }
  return shared.model;
}

export function useCodingConnection() {
  const ls = localServer();
  const local = useSyncExternalStore(ls.subscribe, ls.getState);
  const [access, setAccess] = useState<LocalAccess>();
  useEffect(() => {
    let alive = true;
    if (local.status !== "running") { setAccess(undefined); return; }
    const url = local.url;
    void ls.syncConfig().catch(() => undefined).then((config) => { if (alive) setAccess({ url, config }); });
    return () => { alive = false; };
  }, [ls, local.status, local.url]);
  // `pending`: der lokale Server läuft an (Token wird noch geholt). Dann kein „nicht verbunden“ aufblitzen lassen.
  const { connection, pending } = chooseConnection(local, access, syncConfig.get());
  return { connection, local, pending, turnOnLocal: () => ls.setEnabled(true) };
}
