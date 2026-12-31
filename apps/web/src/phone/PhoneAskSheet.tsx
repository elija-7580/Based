// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Hält das Blatt „Ask Based“ offen, auch wenn sich das Layout darunter ändert: Klappt man ein Falt-Telefon auf, wird
// aus der Telefon-Oberfläche die breite. Hinge das Blatt an der Leiste (`PhoneBar`), verschwände es mitten im Satz.
import { lazy, Suspense, useEffect, useState } from "react";
import type { PaletteCommand } from "../components/NewPalette.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { routeToHash, type Route } from "../shell/router.js";
import { useTitle } from "../shell/shellState.js";
import type { StoreClient } from "../worker/client.js";
import { PHONE_ASK } from "./phoneEvents.js";

// Das Blatt lädt nach dem Start im Hintergrund, damit es beim ersten Tipp sofort da ist.
const loadAsk = () => import("./PhoneAsk.js");
const PhoneAsk = lazy(() => loadAsk().then((m) => ({ default: nativeScreens() ? m.NativeAsk : m.PhoneAsk })));

export function PhoneAskSheet({ client, phone, ai, route, create, onNavigate }: {
  client: StoreClient; phone: boolean; ai: boolean; route: Route; create: readonly PaletteCommand[] | undefined; onNavigate: (r: Route) => void;
}) {
  const at = routeToHash(route);
  const [asking, setAsking] = useState<{ taskID?: string | undefined; at: string }>();
  // Browser Back temporarily changes the URL while History restores the entry below an open overlay.
  // Only a committed route change closes the sheet; that preserves the draft and nested menus during Back.
  if (asking && asking.at !== at) setAsking(undefined);
  // Ohne AI (auch auf beta) und am Rechner wird es nie geladen.
  useEffect(() => {
    if (!ai || !phone) return;
    const warm = setTimeout(() => void loadAsk().catch(() => undefined), 1500);
    return () => clearTimeout(warm);
  }, [ai, phone]);
  useEffect(() => {
    if (!phone) return;
    const ask = (e: Event) => setAsking({ taskID: (e as CustomEvent<string | undefined>).detail ?? undefined, at });
    window.addEventListener(PHONE_ASK, ask);
    return () => window.removeEventListener(PHONE_ASK, ask);
  }, [phone, at]);
  const title = useTitle(client, route.name === "page" ? route.id : undefined);
  if (!asking || asking.at !== at) return null;
  const page = route.name === "page" ? { id: route.id, title: title?.trim() || "this page" } : undefined;
  return <Suspense fallback={null}>
    <PhoneAsk key={asking.taskID ?? "new"} client={client} taskID={asking.taskID} page={page} create={create} onClose={() => setAsking(undefined)} onNavigate={onNavigate} />
  </Suspense>;
}
