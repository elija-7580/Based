// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Was `renamePage` von Meetings braucht. Liegt für sich, weil der Store-Worker Seiten sofort umbenennen kann, den Rest
// der Meetings (meeting-ops.ts samt Markdown) aber erst nach dem ersten Bild lädt.
import { plainText } from "../richtext.js";
import type { Tx, WorkspaceStore } from "./store.js";

/** Ältere Sprachnotizen sind nur am Titel „Voice note …“ zu erkennen: vor dem neuen Namen als solche merken. */
export function retitle(tx: Tx, id: string, title: string) {
  tx.update(id, (b) => {
    if (!b.props?.meeting?.voiceNote && /^voice note\b/i.test(plainText(b.text))) b.props = { ...(b.props ?? {}), meeting: { ...(b.props?.meeting ?? { status: "ready" as const }), voiceNote: true } };
    if (title === "") delete b.text;
    else b.text = title;
  });
}

/** Steht auf der Seite nichts außer dieser Aufnahme (leere Absätze zählen nicht)? */
export function pageHoldsOnly(store: WorkspaceStore, pageID: string, meetingID: string): boolean {
  return store.children("b:" + pageID).every((id) => {
    if (id === meetingID) return true;
    const b = store.blocks.get(id);
    return !b || (b.type === "text" && plainText(b.text).trim() === "" && store.children("b:" + id).length === 0);
  });
}

/** Eine Seite, die nur ihre Aufnahme trägt und so heißt wie sie, wird mit ihr zusammen umbenannt (in `renamePage`). */
export function renameOnlyMeeting(store: WorkspaceStore, tx: Tx, pageID: string, title: string) {
  const id = store.children("b:" + pageID).find((x) => store.blocks.get(x)?.type === "meeting");
  const meeting = id === undefined ? undefined : store.blocks.get(id);
  if (!meeting || plainText(meeting.text) !== plainText(store.blocks.get(pageID)?.text) || !pageHoldsOnly(store, pageID, meeting.id)) return;
  retitle(tx, meeting.id, title);
}
