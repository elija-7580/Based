// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Eingang als Zeilen für SwiftUI (mobile/nativeScreens.ts): dieselben Gruppen, Texte und Zeichen wie die
// gezeichnete Liste (NotificationsScreen.tsx, `Row`).
import { shortAge, type InboxRow, type NotificationData } from "@based/brain";
import type { NativeLead, NativeRow } from "../mobile/nativeScreens.js";
import { symbolLead } from "../mobile/nativeScreens.js";
import { ideaLabel } from "./CaptureTranscript.js";
import { failedTasks } from "./forYouRows.js";
import { categoryIcon, inboxCircle, inboxText, type InboxLine } from "./model.js";

/** Was über der Liste steht und für alle Ansichten gilt. */
export interface InboxFrame { title: string; views: { id: string; label: string }[]; view: string; onView: (id: string) => void; onRefresh: () => Promise<void> }

const leadOf = (row: InboxRow): NativeLead => {
  const h = row.head, circle = inboxCircle(h.kind);
  if (circle) return { state: circle };
  return h.actor && h.actor.kind !== "system" ? { letter: h.actor.name.slice(0, 1).toUpperCase() } : symbolLead(categoryIcon(h.category));
};

/** Wartet auf ein Ja: Das sagt ein Wort, das Blau des Kreises trägt auch, was nur ungelesen ist (Astra, 25.12.2026). */
const asks = (row: InboxRow) => row.head.kind === "needsYou" && !!row.head.body?.startsWith("Wants to ");

export function inboxSections(lines: readonly InboxLine[], now: number, captures: ReadonlyMap<string, { data: NotificationData }>, projects?: ReadonlyMap<string, string>) {
  const out: { id: string; title: string; rows: (NativeRow & { of: InboxRow })[] }[] = [];
  for (const line of lines) {
    if (line.kind === "divider") { out.push({ id: line.label, title: line.label, rows: [] }); continue; }
    const row = line.row, capture = captures.get(row.head.id)?.data, text = inboxText(row.head);
    const stage = capture && ideaLabel(capture);
    const more = failedTasks(row) ? 0 : row.items.length - 1;
    const detail = [stage, asks(row) ? "Needs approval" : undefined, text.detail, more > 0 ? `${more} earlier` : undefined].filter(Boolean).join(" · ");
    const project = projects?.get(row.key);
    out.at(-1)?.rows.push({ of: row, id: row.key, title: text.title, ...(detail ? { detail } : {}), ...(project ? { project } : {}), end: shortAge(row.atMs, now), lead: leadOf(row), ...(row.unseen ? { unread: true as const } : {}) });
  }
  return out;
}
