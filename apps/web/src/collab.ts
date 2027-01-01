// BSD-220 Teil 3: Echtzeit-Text – Seiten-Y.Docs über `<sync-url>/collab` (Hocuspocus, MIT) abgleichen. Die
// Regeln (Abstammung, Rückfall ohne /collab) liegen in @based/editor (CollabBinder); hier nur die Verbindung.
// Token aus dem verschlüsselten Speicher, als Hocuspocus-Auth-Nachricht – nie in der URL.
import { workspaceKey } from "./shell/localWorkspace.js";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { CollabBinder, type CollabBinderOptions, type CollabConnection, type CollabSource, type PresenceChannel, type WindowChannel, type WindowMessage, type YDocStore } from "@based/editor";
import type * as Y from "yjs";
import { liveTextOn, type SyncConfig } from "./worker/protocol.js";

/** `https://host/pfad` → `wss://host/pfad/collab`. */
export function collabURL(syncURL: string): string {
  const u = new URL(syncURL);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = u.pathname.replace(/\/+$/, "") + "/collab";
  u.search = "";
  u.hash = "";
  return u.toString();
}

export function connectHocuspocus(cfg: SyncConfig, name: string, doc: Y.Doc): CollabConnection {
  type Waiter = { ok: () => void; fail: (e: Error) => void };
  let settle: Waiter | undefined;
  let acked: Waiter | undefined;
  const synced = new Promise<void>((ok, fail) => (settle = { ok, fail }));
  synced.catch(() => undefined);
  let live = false;
  let dropped = false;
  let lost: (() => void) | undefined;
  let everything: (() => void) | undefined;
  // Nicht von selbst wieder verbinden: erst `settle` im Binder entscheidet, ob dieses Dokument noch gilt.
  const gone = () => {
    if (!live) return;
    live = false;
    dropped = true;
    provider.disconnect();
    lost?.();
  };
  const provider = new HocuspocusProvider({
    url: collabURL(cfg.url),
    name,
    document: doc,
    token: cfg.token,
    onSynced: () => { live = true; dropped = false; settle?.ok(); },
    onUnsyncedChanges: ({ number }) => { if (number === 0) { acked?.ok(); if (live) everything?.(); } },
    onDisconnect: gone,
    // Beendet der Server nur das Dokument (Freigabe geändert), bleibt die Leitung offen, und `onDisconnect` kommt nicht.
    onClose: gone,
    onAuthenticationFailed: () => { for (const x of [settle, acked]) x?.fail(new Error("collab: not authorised")); },
  });
  const presence = (provider.awareness ?? undefined) as PresenceChannel | undefined;
  return {
    synced,
    destroy: () => provider.destroy(),
    presence,
    onAcked: (fn) => { everything = fn; },
    onLost: (fn) => { lost = fn; if (dropped) fn(); },
    resume: () => {
      // „synced“ heißt nur, dass der Stand des Servers hier ist. Hier zählt die andere Richtung: der Server hat alles
      // bestätigt. Einzeln wartende Updates weg, der Abgleich schickt ohnehin alles, was ihm fehlt; ihre
      // Bestätigungen brächten den Zähler sonst zu früh auf 0.
      const again = new Promise<void>((ok, fail) => (acked = { ok, fail }));
      again.catch(() => undefined);
      (provider.configuration.websocketProvider as unknown as { messageQueue: unknown[] }).messageQueue = [];
      void provider.connect();
      return again;
    },
  };
}

/** Die Fenster dieses Browsers am selben Store: der eigene Workspace, oder die Tabs einer Einladung (`guest`). */
export function otherWindows(guest: string | undefined): WindowChannel | undefined {
  if (typeof BroadcastChannel !== "function") return undefined;
  const channel = new BroadcastChannel(guest === undefined ? workspaceKey("based-live-text") : `based-live-text-guest-${guest}`);
  return {
    post: (m) => channel.postMessage(m),
    onMessage: (fn) => { channel.onmessage = (e: MessageEvent<WindowMessage>) => fn(e.data); },
  };
}

/** Binder für die Shell: verbindet nur, wenn ein Server eingestellt und Echtzeit-Text an ist. */
export function createCollab(docStore: YDocStore, config: () => SyncConfig | undefined, unsynced?: (rootID: string) => Promise<boolean>, docName?: (rootID: string) => string, onWaiting?: (waiting: boolean) => void, onSent?: CollabBinderOptions["onSent"], windows?: WindowChannel): CollabBinder {
  return new CollabBinder({
    docStore,
    ...(docName ? { docName } : {}),
    ...(unsynced ? { unsynced } : {}),
    ...(onWaiting ? { onWaiting } : {}),
    ...(onSent ? { onSent } : {}),
    windows,
    syncTimeoutMs: 2500,
    // Offline nicht erst auf einen Abgleich warten (der Editor öffnete sonst verzögert); ein gespeicherter Stand vom
    // Server verbindet trotzdem – der Provider holt nach, sobald das Netz zurück ist.
    online: () => globalThis.navigator?.onLine !== false,
    connect: (name, doc) => {
      const cfg = config();
      if (!cfg || !liveTextOn(cfg)) return undefined;
      return connectHocuspocus(cfg, name, doc);
    },
  });
}

/**
 * Die Seite selbst und (BSD-252) Synced-Block-Originale, die darin stehen (eigene Wurzeln). Andere Wurzeln lehnt der
 * Server bei der Anmeldung ab; der Binder fällt dann sofort auf Records + Sync zurück.
 */
export function pageCollab(binder: CollabSource, pageID: string, isSyncedOriginal: (rootID: string) => boolean = () => false): CollabSource {
  return { open: (rootID) => (rootID === pageID || isSyncedOriginal(rootID) ? binder.open(rootID) : Promise.resolve(undefined)) };
}

/** ADR 0016 (E7): Y-Zustände des neuen Editors (`text:<seite>`) in derselben Ablage, unter eigenem Schlüssel. */
export function prefixedDocStore(docStore: YDocStore, prefix: string): YDocStore {
  return {
    load: (id) => docStore.load(prefix + id),
    save: (id, state) => docStore.save(prefix + id, state),
    ...(docStore.prepare ? { prepare: (id: string) => docStore.prepare!(prefix + id) } : {}),
  };
}
