// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { blockCommands } from "@based/core";
import { composerDraft } from "../shell/composerDraft.js";
import type { Artifact } from "./artifacts.js";

export type Work = { versions: string[]; draft?: string };

// Scope by transcript and source. The short suffix only indexes the entry, never
// establishes identity. Verify the complete original before restoring anything.
export function artifactDraft(scope: string, item: Artifact) {
  let tag = 0;
  for (let i = 0; i < item.source.length; i++) tag = (Math.imul(tag, 31) + item.source.charCodeAt(i)) | 0;
  const storage = composerDraft(scope && JSON.stringify(["artifact", scope, item.format, tag]));
  const valid = (s: unknown) => typeof s === "string" && s.length <= blockCommands.HTML_FILE_MAX_CHARS;
  function read(): Work {
    try {
      const raw = storage.read();
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved?.base === item.source && Array.isArray(saved.versions) && saved.versions.every(valid) &&
            (saved.draft === undefined || valid(saved.draft))) return saved;
      }
    } catch { /* An invalid tab entry cannot replace the answer. */ }
    return { versions: [] };
  }
  function write(work: Work) {
    const raw = work.draft === undefined && !work.versions.length ? "" :
      JSON.stringify({ base: item.source, versions: work.versions, draft: work.draft });
    storage.write(raw);
    return storage.read() === raw;
  }
  return { read, write };
}
