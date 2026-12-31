// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useLayoutEffect, useRef } from "react";
import type { Route } from "../shell/router.js";
import { dismissViewContext, setViewDetail, viewContextState, type ViewContextState } from "./viewContext.js";

// Keep the selection off the URL and disk. Only the exact history entry created by
// expanding the panel can display it or pass it to the existing model prompt.
const carried = new WeakMap<Route, { from: Route; view: ViewContextState }>();
export function carryChatContext(route: Route, from: Route) {
  const view = viewContextState();
  if (view.context) carried.set(route, { from, view });
}

export function useCarriedContext(route: Route | undefined) {
  const held = route && carried.get(route);
  useLayoutEffect(() => {
    if (!held?.view.context) return;
    const view = held.view;
    setViewDetail("expanded-chat", view.context);
    if (view.dismissed) dismissViewContext();
    return () => {
      const current = viewContextState();
      if (current.context === view.context) held.view = current;
      setViewDetail("expanded-chat", undefined);
    };
  }, [held]);
  return !!held?.view.context;
}

// Only return a marked passage to its page. A different history entry, even
// one pointing at the same document, represents a separate reading session.
export function usePanelReturn(route: Route, visible: boolean) {
  const previous = useRef(route);
  useEffect(() => {
    const held = carried.get(previous.current);
    previous.current = route;
    if (!visible || held?.from !== route || !held.view.context) return;
    const { context, dismissed } = held.view;
    if (route.name === "page" && context.key.startsWith("text:" + route.id + "/")) setViewDetail("text", context);
    if (dismissed && viewContextState().context?.key === context.key) dismissViewContext();
  }, [route, visible]);
}
