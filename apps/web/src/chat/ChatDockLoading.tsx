// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Steht im Start-Chunk an der Stelle des ChatDock, solange dessen Code lädt (BSD-595): zeichnet nichts, merkt sich aber
// ⌘J und „AI chat“, damit das Panel aufgeht, sobald es kann. ⌘⇧J braucht den Chat selbst und gilt erst danach.
import { useEffect, useLayoutEffect } from "react";
import type { History, Route } from "../shell/router.js";
import { dropEarlyPanel, holdEarlyPanel, isChatKey, isChatPanelOpen, mainInPanel, openChatPanel, toggleChatPanel } from "./panel.js";

export function ChatDockLoading({ history, route }: { history: History; route: Route }) {
  const onPage = route.name === "chat";
  // Layout-Effekte: Im selben Commit gibt diese Stelle ab und das ChatDock übernimmt, dazwischen geht keine Taste verloren.
  useLayoutEffect(holdEarlyPanel, []);
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isChatKey(e) || e.shiftKey) return;
      e.preventDefault();
      if (e.repeat) return;
      if (onPage) history.leaveArea("chat");
      else if (isChatPanelOpen()) toggleChatPanel();
      else openChatPanel(mainInPanel());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history, onPage]);
  // Erst nach den Layout-Effekten: Was das ChatDock nicht abgeholt hat (AI ausgeschaltet, Laden gescheitert), verfällt.
  useEffect(() => dropEarlyPanel, []);
  return null;
}
