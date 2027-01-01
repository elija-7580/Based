// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Seite, die dieses Gerät nicht hat: Gelöscht heißt sie nur, wenn es die Löschung kennt. Sonst ist sie vielleicht
// noch unterwegs, und dieselbe Ansicht zeichnet sie, sobald sie ankommt.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { NativeGone } from "../mobile/NativeGone.js";
import type { StoreClient } from "../worker/client.js";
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

/**
 * Steht der Text dieser Seite noch aus? `empty`: Sie hat hier keinen Inhalt; `undefined`, solange sie selbst fehlt.
 * Eine Seite, die schon zu sehen war, wird nicht wieder zum Hinweis, auch wenn jemand alles daraus löscht. War sie offen,
 * bevor der Abgleich begann, bleibt sie bis zur Antwort stehen: Sonst verlöre der Editor Cursor und Eingabe.
 */
export function useTextArriving(client: StoreClient, pageID: string, empty: boolean | undefined): boolean {
  const count = useSyncExternalStore(client.subscribe, () => client.getState().status.arriving);
  const [known, setKnown] = useState<{ id: string; arriving: boolean }>();
  const shown = useRef<string>(undefined), before = useRef<string>(undefined);
  const ask = empty === true && count !== undefined && shown.current !== pageID;
  useEffect(() => {
    if (!ask) return;
    let live = true;
    void client.command({ op: "textArriving", id: pageID }).then((r) => r === true, () => false).then((arriving) => { if (live) setKnown({ id: pageID, arriving }); });
    return () => { live = false; };
  }, [client, pageID, ask, count]);
  const answer = known?.id === pageID ? known.arriving : undefined;
  const arriving = ask && (answer ?? before.current !== pageID);
  const here = empty === false || (empty === true && count !== undefined && answer === false);
  useEffect(() => {
    if (count !== undefined) return;
    setKnown(undefined);
    if (empty) before.current = pageID;
  }, [count, empty, pageID]);
  useEffect(() => { if (here) shown.current = pageID; else if (shown.current !== pageID) shown.current = undefined; }, [here, pageID]);
  return arriving;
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
