// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ReactNode } from "react";
import { RunWrittenPages, useRunWritten } from "../home/RunWritten.js";
import type { StoreClient } from "../worker/client.js";

/** Lauf-Seite: die angelegte Seite vorn. Der eigene Text folgt nur, wenn er mehr sagt als „Seite angelegt“. */
export function RunBodyWithPages({ client, runID, readOnly, onOpenPage, children }: { client: StoreClient; runID: string; readOnly: boolean; onOpenPage: (id: string) => void; children: ReactNode }) {
  const written = useRunWritten(client, runID);
  if (!written) return null;
  return <><RunWrittenPages client={client} written={written} readOnly={readOnly} onOpenPage={onOpenPage} />{written.pageOnly ? null : children}</>;
}
