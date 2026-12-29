// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Server lässt dieses Gerät nicht mehr herein (abgemeldet, widerrufen): das stand nur als „Sync error“ unten in der
// Seitenleiste. Jetzt steht es dort, wo der Nutzer gerade ist, über jeder Ansicht: ein Satz, eine Aktion. Die Aktion
// führt nach Settings → Sync & server; gibt es am Server ein Konto, öffnet dort gleich „Sign in again“.
import { BasedButton, BasedInlineStatus } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { accountConfigured } from "./account.js";
import { isGuest } from "./guest.js";
import type { Route } from "./router.js";
import { syncConfig } from "./storage.js";
import { deviceDenied, requestSignInAgain } from "./syncProblem.js";
import { TOKEN_REFUSED } from "./syncText.js";

export function SyncDenied({ status, route, onNavigate }: { status: { state: string; detail?: string | undefined }; route: Route; onNavigate: (r: Route) => void }) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get)?.url;
  // Ein Gast hat keinen Server einzurichten: gilt sein Link nicht mehr, sagt das der Gast-Start (shell/GuestRevoked.tsx).
  const denied = !isGuest() && !!server && deviceDenied(status);
  /** Hat der Server ein Konto? Dann meldet man sich neu an; sonst koppelt man neu. Vor der Antwort verspricht der Knopf keins von beiden (Astra, E16-021). */
  const [account, setAccount] = useState<boolean>();
  useEffect(() => {
    if (!denied || !server) return setAccount(undefined);
    let live = true;
    void accountConfigured(server).then((has) => { if (live) setAccount(has === true); });
    return () => { live = false; };
  }, [denied, server]);
  // In Settings → Sync & server steht dasselbe mit dem Dialog daneben.
  if (!denied || (route.name === "settings" && route.page === "sync")) return null;
  const open = () => {
    if (account) requestSignInAgain();
    onNavigate({ name: "settings", page: "sync" });
  };
  return (
    <div className="shell-alert" role="alert" data-testid="sync-denied">
      <span className="dot error-dot" aria-hidden="true" />
      <BasedInlineStatus
        message={TOKEN_REFUSED}
        action={<BasedButton label={account === undefined ? "Sync settings…" : account ? "Sign in again…" : "Reconnect…"} variant="secondary" onClick={open} />} />
    </div>
  );
}
