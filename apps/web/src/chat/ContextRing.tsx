// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import type { StoredChatEvent } from "@based/brain";
import { ProgressCircle } from "@based/ui";
import { BasedButton, BasedDialog, BasedIconButton } from "@based/ui/astryx";
import { contextReading } from "./contextReading.js";

export function ContextRing({ events, selected }: { events: readonly StoredChatEvent[]; selected?: string | undefined }) {
  const [open, setOpen] = useState(false);
  const reading = contextReading(events, selected);
  if (!reading) return null;
  const close = () => setOpen(false);
  return <>
    <BasedIconButton label={reading.label} tooltip={reading.label + " · " + reading.detail} testID="chat-context-usage"
      icon={<ProgressCircle part={reading.part} size={16} />} onClick={() => setOpen(true)} />
    {open && <BasedDialog open title={reading.label} onClose={close} actions={<BasedButton label="Done" onClick={close} />}>
      <p className="t-desc">{reading.detail}</p>
    </BasedDialog>}
  </>;
}
