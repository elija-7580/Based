// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { routeToHash } from "../shell/router.js";
import { AccountForm } from "./AccountForm.js";
import { mailStore } from "./store.js";

/** Resolve the destination before displaying a password field in Connections. */
export function AddMailConnection(props: { onDone(message?: string): void; onCancel(): void }) {
  const store = mailStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => { void store.init(); }, [store]);
  if (s.availability === "loading") return <p role="status">Checking your Based server…</p>;
  if (s.availability === "ready" && !s.error) return <AccountForm {...props} />;
  const local = s.availability === "no-server" && s.localOff;
  const openSync = () => {
    props.onDone();
    window.location.hash = routeToHash({ name: "settings", page: "sync" });
  };
  return <div className="mail-form">
    <p className="t-desc">{s.error || (local ? "Turn on the local server on this Mac before adding a mailbox."
      : s.availability === "server-too-old" ? "Update your Based server before adding a mailbox."
      : "Pair this device with your Based server before adding a mailbox.")}</p>
    <div className="mail-form-actions">
      <BasedButton variant="ghost" label="Back" onClick={props.onCancel} />
      {local ? <BasedButton variant="primary" label="Turn on local server" busy={s.serverStarting} onClick={() => void store.startServer()} />
        : <BasedButton variant="primary" label="Open Sync & server" onClick={openSync} />}
    </div>
  </div>;
}
