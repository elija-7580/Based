// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import { BasedButton, BasedLinkRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { byline, label, threadKey, type BriefRow, type Entry } from "./model.js";

/** Every message behind a bundled line, each one opens on its own. Closed at first, so the line stays short. */
export function Evidence({ row, onOpen }: { row: BriefRow; onOpen: (entry: Entry) => void }) {
  const [open, setOpen] = useState(false);
  if (row.evidence.length < 2) return null;
  return <>
    <BasedButton label={open ? "Hide sources" : `Show ${row.evidence.length} sources`} variant="ghost" expanded={open}
      ariaLabel={`${open ? "Hide" : "Show"} ${row.evidence.length} sources · ${row.task?.title ?? label(row.thread.chat)}`} onClick={() => setOpen(!open)} />
    {open && row.evidence.map(entry => <BasedLinkRow key={threadKey(entry.thread.chat) + entry.message.id} label={byline(entry.message)}
      meta={label(entry.thread.chat)} icon={<Icon name="chat" size={16} />} snippet={(entry.message.text ?? "No text").slice(0, 160)} onClick={() => onOpen(entry)} />)}
  </>;
}
