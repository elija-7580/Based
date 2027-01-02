// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Platz des Chat-Panels in der Hülle. Bis sein Code da ist, hört ChatDockLoading auf ⌘J und „AI chat“, auch nach einem
// Fehler. Den zeigt das Panel erst, wenn jemand den Chat öffnen will; bis dahin versucht es der Teil still weiter.
import { Suspense, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { ChatDock } from "../components/viewParts.js";
import { PartLoading } from "../shell/part.js";
import type { History, Route } from "../shell/router.js";
import { ViewBoundary } from "../shell/ViewBoundary.js";
import type { StoreClient } from "../worker/client.js";
import { ChatDockLoading } from "./ChatDockLoading.js";
import { isChatPanelOpen, subscribeChatPanel, toggleChatPanel } from "./panel.js";

interface Props {
  client: StoreClient;
  history: History;
  route: Route;
  homePage: string | undefined;
  /** Der Workspace ging nicht auf: Diese Meldung hat Vorrang. */
  quiet: boolean;
}

/** Meldet im selben Commit, in dem das ChatDock steht: Dazwischen geht keine Taste verloren. */
function Arrived({ tell }: { tell: () => void }) {
  useLayoutEffect(tell, [tell]);
  return null;
}

export function ChatHost({ client, history, route, homePage, quiet }: Props) {
  const wanted = useSyncExternalStore(subscribeChatPanel, isChatPanelOpen);
  const [arrived, setArrived] = useState(false);
  const [tell] = useState(() => () => setArrived(true));
  return <>
    <ViewBoundary area="Chat" quiet={quiet || !wanted} reset={wanted} close={toggleChatPanel}>
      <Suspense fallback={wanted ? <PartLoading /> : null}>
        <ChatDock client={client} history={history} route={route} homePage={homePage} />
        <Arrived tell={tell} />
      </Suspense>
    </ViewBoundary>
    {arrived ? null : <ChatDockLoading history={history} route={route} />}
  </>;
}
