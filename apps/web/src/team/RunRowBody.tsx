// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect } from "react";
import { RunWrittenPages, useRunWritten } from "../home/RunWritten.js";
import type { StoreClient } from "../worker/client.js";

/** Lauf-Seite: die angelegte Seite vorn. `onText` sagt, ob der eigene Text folgt: nur, wenn er mehr sagt als „Seite angelegt“. */
export function RunPages({ client, runID, readOnly, onOpenPage, onText }: { client: StoreClient; runID: string; readOnly: boolean; onOpenPage: (id: string) => void; onText: (follows: boolean) => void }) {
  const written = useRunWritten(client, runID);
  const follows = written && !written.pageOnly;
  useLayoutEffect(() => { if (follows !== undefined) onText(follows); }, [follows, onText]);
  return written ? <RunWrittenPages client={client} written={written} readOnly={readOnly} onOpenPage={onOpenPage} /> : null;
}
