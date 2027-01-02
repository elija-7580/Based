// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Zugang des Gastes hat sich geändert, und er hat die Frage nach seinem ungesendeten Text abgebrochen (#978). Der Text
// liegt dann nur noch in diesem Tab: Er bleibt sichtbar und markierbar, auch wenn die Zwischenablage nicht geht.
import { BasedButton, BasedInlineStatus } from "@based/ui/astryx";
import type { LeftText } from "./guestUnsent.js";

export function GuestLeftText({ left }: { left: LeftText }) {
  return <>
    <div className="shell-alert" role="alert" data-testid="guest-left-text">
      <span className="dot error-dot" aria-hidden="true" />
      <BasedInlineStatus message="Your access changed, and this text wasn’t sent. It’s gone when you reload."
        action={<BasedButton label="Copy and reload…" variant="secondary" onClick={left.leave} />} />
    </div>
    <pre className="shell-left-text" tabIndex={0} aria-label="Text that wasn’t sent">{left.text}</pre>
  </>;
}
