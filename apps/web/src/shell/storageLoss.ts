// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Browser räumen den Speicher einer Website (volle Platte, „Websitedaten löschen“). Danach sieht ein Start aus wie der
// allererste. localStorage liegt getrennt davon und bleibt oft: Dort steht, dass es hier einen Workspace mit Inhalt gab.
// Fehlt seine Datei beim Start, sagt Based das (shell/StorageAlert.tsx), statt Seiten „gelöscht“ zu nennen.
// Hier steht nur ja/nein, nichts aus dem Workspace.
import { workspaceKey } from "./localWorkspace.js";
import { diskFull } from "../worker/diskFull.js";
import type { InitResult, StatusInfo } from "../worker/protocol.js";

const KEY = workspaceKey("based.workspaceHere");

export interface WorkspaceMark {
  /** Auf diesem Gerät liegt ein Workspace, in dem jemand etwas getan hat. */
  content?: true;
  /** Er war bei einem Start weg. `seen`: der Hinweis dazu ist geschlossen. */
  lost?: "shown" | "seen";
}

const listeners = new Set<() => void>();
let cache: WorkspaceMark | undefined;
let listening = false;

function load(): WorkspaceMark {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}") as WorkspaceMark | null;
    return { ...(v?.content === true ? { content: true as const } : {}), ...(v?.lost === "shown" || v?.lost === "seen" ? { lost: v.lost } : {}) };
  } catch {
    return {};
  }
}

function save(next: WorkspaceMark) {
  cache = next;
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(next)); } catch { /* nur für diese Sitzung */ }
  for (const fn of [...listeners]) fn();
}

export const workspaceMark = {
  get: (): WorkspaceMark => (cache ??= load()),
  subscribe(fn: () => void): () => void {
    if (!listening && typeof addEventListener === "function") {
      listening = true;
      // Ein anderes Fenster hat den Verlust bemerkt oder den Hinweis geschlossen.
      addEventListener("storage", (e: StorageEvent) => {
        if (e.key !== KEY && e.key !== null) return;
        cache = undefined;
        for (const f of [...listeners]) f();
      });
    }
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  /**
   * Nach `init`: Wurde die Datei gerade neu angelegt, obwohl hier schon ein Workspace lag? Ein selbst geleerter
   * Workspace hat seine Datei noch, ein erster Besuch keinen Merker. Mit Server holt der Sync alles zurück.
   */
  noteInit(r: Pick<InitResult, "persistent" | "newFile">, hasServer: boolean): boolean {
    if (hasServer || !r.persistent || !r.newFile || !workspaceMark.get().content) return false;
    save({ lost: "shown" });
    return true;
  },
  /** Es liegt etwas dauerhaft hier, das weg sein könnte. */
  noteContent(): void {
    const mark = workspaceMark.get();
    if (!mark.content) save({ ...mark, content: true });
  },
  dismiss(): void {
    const mark = workspaceMark.get();
    if (mark.lost === "shown") save({ ...mark, lost: "seen" });
  },
  /** nur für Tests */
  _reset(): void { cache = undefined; },
};

/**
 * `gone`: der Browser hat die Dateien unter dem offenen Fenster gelöscht. `unopened`: hier liegt ein Workspace, er ging
 * aber nicht auf. `full`/`memory`: es war nie Platz bzw. der Browser gibt keinen Speicher her. `offline`: nur der Server
 * speichert, und er ist nicht erreichbar. `missing`: der Workspace war beim Start weg.
 */
export type StorageAlertKind = "gone" | "unopened" | "full" | "memory" | "offline" | "missing";

export function storageAlertKind(status: Pick<StatusInfo, "state" | "persistent" | "detail" | "sync" | "storageGone">, mark: WorkspaceMark, hasServer: boolean): StorageAlertKind | undefined {
  if (status.state === "starting") return undefined;
  if (!status.persistent) {
    if (hasServer) return [status.state, status.sync].some((s) => s === "offline" || s === "error") ? "offline" : undefined;
    if (status.storageGone) return "gone";
    if (mark.content) return "unopened";
    return diskFull(status.detail) ? "full" : "memory";
  }
  return mark.lost === "shown" && !hasServer ? "missing" : undefined;
}

/** Ginge beim Neuladen oder Schließen etwas verloren, weil es nur in diesem Fenster steht? */
export const onlyInWindow = (kind: StorageAlertKind | undefined, status: Pick<StatusInfo, "canUndo" | "changedHere">): boolean =>
  kind === "gone" || (kind !== undefined && kind !== "missing" && (status.canUndo || status.changedHere === true));

/**
 * Playwrights WebKit hat in jedem Test nur Speicher im Arbeitsspeicher; dort stünde der Hinweis über jeder Ansicht.
 * In automatisierten Browsern also nur, wenn ein Test ihn will (wie `welcomeAllowed` in firstRun.ts).
 */
export function memoryAlertsAllowed(env: { webdriver?: boolean; force?: unknown } = {
  webdriver: (globalThis.navigator as Navigator | undefined)?.webdriver,
  force: (globalThis as { __basedStorageAlert?: unknown }).__basedStorageAlert,
}): boolean {
  return env.force === true || env.webdriver !== true;
}
