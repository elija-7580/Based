// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { routeToHash } from "../shell/router.js";
import { GoogleMailForm } from "./GoogleMailForm.js";
import { AccountForm } from "./AccountForm.js";
import { mailStore } from "./store.js";
import "./mail.css";

/** Resolve the destination before displaying a password field in Connections. */
export function AddMailConnection(props: { google?: boolean; /** Mit `google`: aus „Google Calendar“ geöffnet, der Kalender ist vorgewählt. */ calendar?: boolean; provider?: string; onDone(message?: string): void; onCancel(): void }) {
  const store = mailStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => { void store.init(); }, [store]);
  if (s.availability === "loading") return <p role="status">Checking your Based server…</p>;
  if (s.availability === "ready" && !s.error) return props.google
    ? <GoogleMailForm target={store.serverURL()} calendar={props.calendar} onBack={props.onCancel} onDone={props.onDone} />
    : <AccountForm {...props} />;
  const local = s.availability === "no-server" && s.localOff;
  const openSync = () => {
    props.onDone();
    window.location.hash = routeToHash({ name: "settings", page: "sync" });
  };
  return <div className="mail-form">
    <p className="t-desc">{s.error || (local ? "Mail runs through Based's local server on this Mac, so your password and your mail stay here."
      : s.availability === "server-too-old" ? "Mail requires a server update."
      : "Mail runs through a Based server. Connect yours first, then come back here. The Mac app can also run one locally.")}</p>
    <div className="mail-form-actions">
      <BasedButton variant="ghost" label="Back" onClick={props.onCancel} />
      {local ? <BasedButton variant="primary" label="Turn on local server" busy={s.serverStarting} onClick={() => void store.startServer()} />
        : <BasedButton variant="primary" label="Open Sync & server" onClick={openSync} />}
    </div>
  </div>;
}
