// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Markierter Text einer Seite im Chat daneben: Der Editor meldet, was markiert ist (packages/editor picked.ts), die Zeile
// „Looking at“ nennt es, und mit der nächsten Nachricht geht der Wortlaut mit. „Ask in chat“ öffnet das Panel und stellt
// den Cursor ins Eingabefeld. Am Telefon gibt es kein Panel, für Gäste keinen Chat: dort bleibt alles, wie es ist.
import type { PickedText } from "@based/editor";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { isGuest } from "../shell/guest.js";
import type { StoreClient } from "../worker/client.js";
import { isChatPanelOpen, openChatPanel, subscribeChatPanel } from "./panel.js";
import { markedBoardContext, markedContext, setViewDetail, subscribeViewContext, viewContextState } from "./viewContext.js";

/** Ein Klick hier meint noch das Markierte: der Chat selbst und alles, was über der Seite liegt. */
const KEEPS = ".chat-dock, .agent-tab, .bx2-menu, [data-testid=topbar-ai], [role=menu], [role=dialog], [role=listbox], .nf-layer";

const clear = () => setViewDetail("text", undefined);

/** Ins Eingabefeld; ein eben geöffnetes Panel nimmt sich den Fokus selbst, sobald es geladen ist. */
function ask() {
  openChatPanel();
  requestAnimationFrame(() => document.querySelector<HTMLElement>(".chat-dock textarea.composer-input")?.focus());
}

export function useAskChat(pageID: string, client: StoreClient | undefined, aiOn: boolean) {
  const phone = useIsPhone();
  const on = !!client && aiOn && !phone && !isGuest();
  const onPickText = useCallback((picked: PickedText | undefined) => {
    setViewDetail("text", picked && markedContext({ id: pageID, title: client?.getState().titles.get(pageID) }, picked));
  }, [client, pageID]);
  /** „Ask“ auf einem Board: Die Auswahl gilt ab dem Klick, nicht schon ab dem Markieren. */
  const onAskBoard = useCallback((picked: { blocks: string[]; text: string }) => {
    setViewDetail("text", markedBoardContext({ id: pageID, title: client?.getState().titles.get(pageID) }, picked));
    ask();
  }, [client, pageID]);
  useEffect(() => {
    if (!on) return;
    const down = (e: PointerEvent) => {
      if (e.button === 0 && !(e.target as Element | null)?.closest?.(KEEPS)) clear();
    };
    document.addEventListener("pointerdown", down, true);
    return () => { document.removeEventListener("pointerdown", down, true); clear(); };
  }, [on, pageID]);
  const view = useSyncExternalStore(subscribeViewContext, viewContextState);
  const open = useSyncExternalStore(subscribeChatPanel, isChatPanelOpen);
  if (!on) return undefined;
  return { onPickText, onAskChat: ask, onAskBoard, asked: open && !view.dismissed && !!view.context?.key.startsWith(`text:${pageID}/`) };
}
