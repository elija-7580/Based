// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { blockCommands } from "@based/core";
import { composerDraft } from "../shell/composerDraft.js";
import type { Artifact } from "./artifacts.js";

/** `bases[i]`, `base`: aus welcher Fassung `versions[i]` und der Entwurf entstanden (0 ist die Antwort selbst). */
export type Work = { versions: string[]; draft?: string; bases?: number[]; base?: number };

// Zwei Quellen können dieselbe Kurzkennung haben; dann liegt die zweite im nächsten Platz, statt die erste zu ersetzen.
const SLOTS = 4;

// Scope by transcript and source. The short suffix only indexes the entry, never
// establishes identity. Verify the complete original before restoring anything.
export function artifactDraft(scope: string, item: Artifact) {
  let tag = 0;
  for (let i = 0; i < item.source.length; i++) tag = (Math.imul(tag, 31) + item.source.charCodeAt(i)) | 0;
  const slots = Array.from({ length: SLOTS }, (_, n) => composerDraft(scope && JSON.stringify(["artifact", scope, item.format, tag, ...(n ? [n] : [])]), { tabOnly: true }));
  const owner = (raw: string): unknown => { try { return JSON.parse(raw)?.base; } catch { return undefined; } };
  const mine = () => slots.find(s => { const raw = s.read(); return !!raw && owner(raw) === item.source; });
  const valid = (s: unknown) => typeof s === "string" && s.length <= blockCommands.HTML_FILE_MAX_CHARS;
  function read(): Work {
    try {
      const raw = mine()?.read();
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved?.base === item.source && Array.isArray(saved.versions) && saved.versions.every(valid) &&
            (saved.draft === undefined || valid(saved.draft))) {
          const place = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= saved.versions.length;
          return { versions: saved.versions, ...(saved.draft === undefined ? {} : { draft: saved.draft }),
            ...(Array.isArray(saved.bases) && saved.bases.every(place) ? { bases: saved.bases } : {}), ...(place(saved.from) ? { base: saved.from } : {}) };
        }
      }
    } catch { /* An invalid tab entry cannot replace the answer. */ }
    return { versions: [] };
  }
  function write(work: Work) {
    const raw = work.draft === undefined && !work.versions.length ? "" :
      JSON.stringify({ base: item.source, versions: work.versions, draft: work.draft, bases: work.bases, from: work.base });
    const storage = mine() ?? slots.find(s => !s.read()) ?? slots[SLOTS - 1]!;
    storage.write(raw);
    return storage.read() === raw;
  }
  return { read, write };
}
