// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gast-Tab in der iPhone-App: Die Leisten stellt sonst phone/PhoneBar.tsx, mit den Orten des Besitzers. Ein Gast hat nur
// die geteilte Seite, ihren Papierkorb und den Weg hinaus (shell/guestScope.ts), aber dieselben Leisten von iOS.
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { guestWorkspaceName, leaveGuest } from "../shell/guest.js";
import type { Route } from "../shell/router.js";
import { barsPort, followBars } from "./nativeBars.js";
import { closeNativeSearch } from "./nativeScreens.js";

export function NativeGuest({ route, home, title, onNavigate, onSearch }: { route: Route; /** Die geteilte Seite, wenn es sie gibt. */ home: string | undefined; title: string; onNavigate: (r: Route) => void; onSearch: () => void }) {
  const bars = useRef<ReturnType<typeof followBars>>(undefined);
  const label = title || "Shared page";
  const given = useEffectEvent(() => ({
    tabs: [{ id: "home", label, symbol: "doc.text" }], tab: "home", workspace: guestWorkspaceName() ?? "Shared with you",
    // Ganz oben ist die geteilte Seite, oder der Hinweis, dass es keine gibt. Vom Papierkorb führt auch dorthin ein Weg zurück.
    ...((home === undefined ? route.name !== "trash" : route.name === "page" && route.id === home) ? { root: true as const } : {}),
  }));
  const tab = useEffectEvent((id: string) => {
    if (id === "search") { onSearch(); return; }
    closeNativeSearch();
    onNavigate(home === undefined ? { name: "home" } : { name: "page", id: home });
  });
  const places = useEffectEvent(() => [
    ...(home === undefined ? [] : [{ label, icon: "page" as const, run: () => tab("home") }]),
    { label: "Trash", icon: "trash" as const, run: () => { closeNativeSearch(); onNavigate({ name: "trash" }); } },
    { separator: true as const },
    { label: "Open Based", icon: "home" as const, run: () => leaveGuest() },
  ]);
  useLayoutEffect(() => {
    const port = barsPort();
    if (!port) return;
    // Fragen, sprechen und anlegen gibt es für Gäste nicht; ohne diese Angaben zeigt iOS dafür auch keinen Knopf.
    bars.current = followBars(port, () => given(), { tab: (id) => tab(id), ask: () => undefined, speak: () => undefined, create: () => [], places: () => places() });
    return () => bars.current?.stop();
  }, []);
  useEffect(() => { bars.current?.update(); });
  return null;
}
