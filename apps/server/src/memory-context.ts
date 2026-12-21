// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { E5_CALIBRATION, pageSections, textHash, type RankAgentFacts } from "@based/brain";
import type { Pages } from "./pages.js";

/** Reuse the installed server index. No download, remote inference or second copy of memory data. */
export function rankServerFacts(pages: Pages): RankAgentFacts {
  return async (query, eligible) => {
    const source = pages.vectors?.();
    if (!source || !source.index.size || !eligible.size) return [];
    const { index, embedder } = source;
    const [q] = await embedder.embed([query], AbortSignal.timeout(1500), "query");
    const current = pages.vectors?.();
    if (!q || current?.index !== index || current.embedder !== embedder) return [];
    const ids = new Set<string>();
    const floor = source.calibration?.floor ?? E5_CALIBRATION.floor;
    // Scope before top-k, even if unrelated pages dominate the global shortlist.
    for (const hit of index.search(q, 40, { pageIDs: eligible })) {
      if (hit.score <= floor || ids.has(hit.pageID)) continue;
      const section = pageSections(pages.store, hit.pageID, undefined, source.imageText)[hit.chunk];
      if (section && textHash(section.text) === index.hashesOf(hit.pageID)[hit.chunk]) ids.add(hit.pageID);
      if (ids.size >= 12) break;
    }
    return [...ids];
  };
}
