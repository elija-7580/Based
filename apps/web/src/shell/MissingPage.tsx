// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Seite, die dieses Gerät nicht hat: Gelöscht heißt sie nur, wenn es die Löschung kennt. Sonst ist sie vielleicht
// noch unterwegs, und dieselbe Ansicht zeichnet sie, sobald sie ankommt.
import { useEffect, useState, useSyncExternalStore } from "react";
import { NativeGone } from "../mobile/NativeGone.js";
import type { StoreClient } from "../worker/client.js";
import type { PageReplica } from "../worker/pageReplica.js";
import type { SyncState } from "../worker/protocol.js";
import { syncConfig } from "./storage.js";
import { workspaceMark } from "./storageLoss.js";

const DELETED = { title: "This page was deleted", text: "The link leads to a page that is no longer in this workspace." };

/** Der ganze Workspace war beim Start weg (storageLoss.ts): Niemand hat diese Seite gelöscht. */
const LOST = { title: "This page isn’t on this device any more", text: "The workspace it was in is no longer on this device." };

/** `undefined`: noch nicht zu sagen, es wird noch geladen. `deleted`: `undefined`, solange die Antwort aussteht. */
export function missingPage(sync: SyncState, deleted: boolean | undefined): { title: string; text: string } | undefined {
  if (deleted) return DELETED;
  if (deleted === undefined || sync === "starting" || sync === "syncing") return undefined;
  if (sync === "offline" || sync === "error") return { title: "This page isn’t on this device yet", text: "It opens here as soon as it arrives." };
  if (sync === "synced") return { title: "This page isn’t in this workspace yet", text: "If someone just made it, it opens here as soon as it arrives." };
  return { title: "This page isn’t in this workspace", text: "It may have been deleted." };
}

/** Was über die fehlende Seite `pageID` zu sagen ist; fragt nach jedem Wechsel des Sync-Zustands neu. */
export function useMissingPage(client: StoreClient, pageID: string): ReturnType<typeof missingPage> {
  const status = useSyncExternalStore(client.subscribe, () => client.getState().status);
  const sync = status.sync ?? status.state;
  const [known, setKnown] = useState<{ id: string; deleted: boolean }>();
  useEffect(() => {
    let live = true;
    void client.command({ op: "pageDeleted", id: pageID }).then((r) => r === true, () => false).then((deleted) => { if (live) setKnown({ id: pageID, deleted }); });
    return () => { live = false; };
  }, [client, pageID, sync]);
  const lost = !!useSyncExternalStore(workspaceMark.subscribe, workspaceMark.get).lost && !syncConfig.get()?.url;
  return lost ? LOST : missingPage(sync, known?.id === pageID ? known.deleted : undefined);
}

/** Der Text einer Seite, die mit der Seitenleiste schon da ist: Bis er kommt, ist sie nicht leer, sondern unterwegs. */
export function arrivingText(sync: SyncState): { title: string; text: string } | undefined {
  return sync === "starting" || sync === "syncing" || sync === "synced" ? undefined : missingPage("offline", false);
}

const never = () => () => undefined;

/** Steht der Text dieser Seite noch aus (`PageReplica.waiting`)? `empty`: Sie hat hier keinen Inhalt. */
export function useTextArriving(replica: Pick<PageReplica, "waiting" | "onWaiting"> | undefined, empty: boolean): boolean {
  return useSyncExternalStore(replica?.onWaiting ?? never, () => replica?.waiting === true) && empty;
}

/** `arriving`: Die Seite selbst ist hier, nur ihr Text fehlt noch. */
export function MissingPage({ client, pageID, native = false, className = "", arriving = false }: { client: StoreClient; pageID: string; native?: boolean; className?: string; arriving?: boolean }) {
  const missing = useMissingPage(client, pageID);
  const status = useSyncExternalStore(client.subscribe, () => client.getState().status);
  const gone = arriving ? arrivingText(status.sync ?? status.state) : missing;
  if (!gone) return <p className={"t-desc page-opening " + className} role="status" aria-busy="true">Opening…</p>;
  return <>
    <p className={"t-desc " + className} role="status" data-testid="page-missing">{gone === DELETED || gone === LOST ? gone.title + "." : `${gone.title}. ${gone.text}`}</p>
    {native ? <NativeGone pageID={pageID} title={gone.title} text={gone.text} /> : null}
  </>;
}
