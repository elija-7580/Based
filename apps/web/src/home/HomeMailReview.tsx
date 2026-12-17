// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { BasedLinkRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { mailStore } from "../mail/store.js";
import { commandVisible } from "../shell/beta.js";
import type { StoreClient } from "../worker/client.js";
import { mailBriefLabel, pendingMail } from "./mailBrief.js";

const Dialog = lazy(() => import("../mail/ReplyReview.js").then(m => ({ default: m.ReplyReviewDialog })));

export function useHomeMail(client: StoreClient, ready: boolean, showLink: boolean) {
  const store = mailStore();
  const enabled = ready && commandVisible("mail");
  const [open, setOpen] = useState<string>();
  useEffect(() => enabled ? store.watchReviews() : undefined, [enabled, store]);
  const count = useSyncExternalStore(store.subscribe, () => enabled ? pendingMail(store.getState()).count : 0);
  const review = () => setOpen(pendingMail(store.getState()).first);
  const action = enabled && <>
    {showLink && count > 0 && <BasedLinkRow label={mailBriefLabel(count)} meta="Open" icon={<Icon name="mail" size={16} />}
      testID="home-review-replies" onClick={review} />}
    {open && <Suspense fallback={<span role="status">Opening replies…</span>}>
      <Dialog store={store} client={client} initialAccount={open} onClose={() => setOpen(undefined)} />
    </Suspense>}
  </>;
  return { count, action, review };
}
