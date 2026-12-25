// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedPhoneRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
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
    {showLink && count > 0 && !nativeScreens() && <div className="phone-group"><BasedPhoneRow lead={<Icon name="mail" size={20} />} title={mailBriefLabel(count)}
      testID="home-review-replies" onClick={review} /></div>}
    {open && <Suspense fallback={<span role="status">Opening replies…</span>}>
      <Dialog store={store} client={client} initialAccount={open} onClose={() => setOpen(undefined)} />
    </Suspense>}
  </>;
  return { count, action, review };
}

// Use the run's account, even if a different one was last selected in Mail.
export function RunReplies({ client, accountID, mail }: { client: StoreClient; accountID: string | undefined; mail: () => void }) {
  const store = mailStore();
  const [open, setOpen] = useState(false);
  useEffect(() => store.watchReviews(), [store]);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  if (!accountID || !state.accounts.some(a => a.id === accountID)) {
    return <BasedButton label="Open Mail" onClick={mail} />;
  }
  return <>
    <BasedButton label="Review account replies" onClick={() => setOpen(true)} />
    {open && <Suspense fallback={<span role="status">Opening replies…</span>}>
      <Dialog store={store} client={client} initialAccount={accountID} onClose={() => setOpen(false)} />
    </Suspense>}
  </>;
}
