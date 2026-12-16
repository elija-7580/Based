// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { MailState } from "../mail/store.js";

/** Only count live, server-reported suggestions. An ordinary IMAP draft does not need this decision. */
export function pendingMail(state: Pick<MailState, "availability" | "accounts" | "offline" | "error">) {
  let count = 0, first: string | undefined;
  if (state.availability === "ready" && !state.offline && !state.error) {
    for (const account of state.accounts) {
      const n = account.replyReviewCount ?? 0;
      if (account.state !== "connected" || !Number.isSafeInteger(n) || n <= 0) continue;
      count += n;
      first ??= account.id;
    }
  }
  return { count, first };
}

export const mailBriefLabel = (n: number) => n === 1 ? "1 email draft to review" : n + " email drafts to review";
