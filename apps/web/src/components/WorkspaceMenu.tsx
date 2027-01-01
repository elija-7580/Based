// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { activeSlot, slots, switchWorkspace } from "../shell/localWorkspace.js";
import { useLayoutEffect, useRef } from "react";
import { BasedMenu } from "@based/ui/astryx";
import { routeToHash, type Route } from "../shell/router.js";

export function WorkspaceMenu({ name, route, navigate, customize }: {
  name: string; customize: () => void; route: Route; navigate: (route: Route) => void;
}) {
  const from = useRef<string | undefined>(undefined);
  const host = useRef<HTMLSpanElement>(null);
  const open = (page?: string) => {
    if (route.name !== "settings") from.current = routeToHash(route);
    navigate({ name: "settings", ...(page ? { page } : {}) });
  };
  useLayoutEffect(() => {
    if (route.name === "settings" || from.current === undefined) return;
    const back = from.current === routeToHash(route);
    from.current = undefined;
    if (back) host.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [route]);
  return <span ref={host} className="based-menu-host">
    <BasedMenu label={"Workspace menu, " + name} title={<span className="workspace-name" title={name}><span className="workspace-mark" data-tone="sun" data-theme="light" aria-hidden="true" data-letter={[...name][0]?.toUpperCase()} /><span className="t-label">{name}</span></span>} variant="ghost"
      items={[
        { label: "Home & pages", onSelect: () => open("editor") },
        { label: "Customize sidebar", onSelect: customize },
        { label: "Workspace settings", description: switchWorkspace ? `${name} · Workspace ${activeSlot}` : name, onSelect: () => open("workspace") },
        { label: "Settings", onSelect: () => open() },
        ...(switchWorkspace ? slots.filter(slot => slot !== activeSlot).map(slot => ({
          label: `Switch to workspace ${slot}`, description: "On this browser", onSelect: () => { void switchWorkspace?.(slot); },
        })) : []),
      ]} />
  </span>;
}
