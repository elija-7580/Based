// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Knöpfe zu den Seiten, die ein Lauf geschrieben hat: unter Agents, auf der Seite des Laufs und an der Rückfrage des
// Hauptagenten im Projekt. Wer ein Ergebnis abnehmen soll, muss es von dort aus öffnen können.
import { useMemo } from "react";
import type { Rec, RunData } from "@based/brain";
import { BasedButton } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { useRunEvents } from "./hooks.js";
import { runPages } from "./runPages.js";

/** Seiten, die der Lauf angelegt oder ergänzt hat: ein Klick führt hin (höchstens drei, der Rest steht im Protokoll). */
export function WrittenPages({ client, run, skip, onOpen }: { client: Pick<StoreClient, "chatLoad">; run: Pick<Rec<RunData>, "data">; skip?: string | undefined; onOpen: (pageID: string) => void }) {
  const events = useRunEvents(client, run.data.chatID, true);
  const pages = useMemo(() => runPages(events).filter((p) => p.pageID !== skip), [events, skip]);
  return <>{pages.slice(0, 3).map((p) => <BasedButton key={p.pageID} label={p.label ? `Open “${p.label}”` : "Open page"} variant="ghost" onClick={() => onOpen(p.pageID)} />)}</>;
}
