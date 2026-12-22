// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedNavRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";

export const QUICK_NOTE = "based:phone-quick-note";

// The phone shell owns the draft, microphone and recovery even when Home unmounts.
export function PhoneQuickActions({ onPick }: { onPick?: () => void }) {
  function pick(mode: "text" | "voice") {
    onPick?.();
    window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: mode }));
  }
  return <section className="phone-quick" aria-label="Quick capture">
    <BasedNavRow label="Quick note" testID={onPick ? "new-text" : "phone-text"} icon={<Icon name="edit" size={20} />} onClick={() => pick("text")} />
    <BasedNavRow label="Record" testID={onPick ? "new-voice" : "phone-voice"} icon={<Icon name="mic" size={20} />} onClick={() => pick("voice")} />
  </section>;
}
