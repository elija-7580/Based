// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { derivedID, isTrashed, meetingInfo, meetingTranscript, type WorkspaceStore } from "@based/core";
import type { NotificationData } from "@based/brain";

/** Check the capture-page relationship again before starting transcription. A later edit might
 *  have attached a different recording, moved the meeting or added an existing transcript. */
export function captureMeeting(store: WorkspaceStore, data: NotificationData) {
  const page = data.target?.id;
  const file = data.captureFile;
  const capture = data.captureID;
  if (!page || !capture || !file?.mime?.startsWith("audio/") || data.target?.type !== "page"
    || data.kind !== "capture" || isTrashed(store, page) || store.isReadOnly
    || !["watch", "share", "inbox"].some(source => derivedID("capture-page-v1", source, capture) === page)) return;
  for (const id of store.children("b:" + page)) {
    const block = store.blocks.get(id);
    if (block?.type !== "meeting" || block.trashedAt !== undefined) continue;
    const info = meetingInfo(store, id);
    if (!info || info.tracks?.length !== 1 || info.tracks[0]?.asset.id !== file.id || info.tracks[0].role !== "upload") continue;
    return { id, hasTranscript: meetingTranscript(store, id).length > 0 };
  }
}
