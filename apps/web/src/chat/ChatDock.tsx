// BSD-159: ⌘J öffnet den Chat als rechtes Panel (Breite ziehbar, gemerkt) bzw. schließt es; „Open as page“ zeigt
// ihn als Vollseite (Route #chat). Die Chat-Liste hält der Store-Worker aktuell (`chats`-Ereignis).
import { guarded, ViewBoundary } from "../shell/ViewBoundary.js";
import { MAIN_CONVERSATION, type ChatInfo } from "@based/brain";
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { homeConversation } from "./agentNode.js";
import { part } from "../shell/part.js";
import { sameRoute, type History, type Route } from "../shell/router.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import type { StoreClient } from "../worker/client.js";
import { showAgentNode } from "../shell/storage.js";
import { isGuest } from "../shell/guest.js";
import { askToTalk, isTalkKey } from "./talkKey.js";
import { useNodePosition } from "./nodeMotion.js";
import { AgentButton } from "./AgentButton.js";
import { dockWidth, sidebarSpace, useChatDock } from "./dockLayout.js";
import { isChatKey, mainInPanel, takeEarlyPanel, type PanelTarget } from "./panel.js";
import { chatController, onOpenChatPanel, openChatPanel, restoreLastChat, setChatPanelOpen } from "./runtime.js";
import { openOverlay } from "@based/ui/native";
import { useRetry } from "../components/LoadProblem.js";
import { composing } from "../shell/composing.js";
import { carryChatContext, usePanelReturn } from "./chatTransfer.js";
import { isTalk } from "./projectThread.js";
import type { ChatListState } from "./ChatView.js";
// BSD-280: die Chat-Ansicht (Markdown, Code) erst laden, wenn der Chat aufgeht – nicht im Start-Bundle.
const ChatView = part(() => import("./ChatView.js").then((m) => m.ChatView));

const WIDTH_KEY = "based.chatWidth";
const OPEN_KEY = "based.chatOpen";
const MIN = 320;
const MAX = 900;

function readNumber(key: string, fallback: number): number {
  try {
    const n = Number(globalThis.localStorage?.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, v: string) {
  try {
    globalThis.localStorage?.setItem(key, v);
  } catch {
    // nur für diese Sitzung
  }
}


/** `list`: warum noch keine Chats dastehen. Ohne steht fest, welche es gibt. */
function useChats(client: StoreClient): { chats: readonly ChatInfo[]; list: ChatListState | undefined } {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const [failed, setFailed] = useState(false);
  const { attempt, retry } = useRetry();
  const missing = state.ready && !state.chats;
  useEffect(() => { if (missing) restoreLastChat(chatController(client)); }, [client, missing]);
  useEffect(() => {
    if (!missing) return;
    let live = true;
    setFailed(false);
    client.chatList().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, missing, attempt]);
  useEffect(() => { if (state.chats) chatController(client).follow(state.chats); }, [client, state.chats]);
  return { chats: state.chats ?? NONE, list: state.chats ? undefined : { ...(failed ? { retry } : {}) } };
}
const NONE: readonly ChatInfo[] = [];

/** Button and shortcut must dock exactly what is visible, including aliases for Main agent turns. */
function dockChat(client: StoreClient, history: History, route: Route) {
  if (route.name !== "chat") return;
  const main = !route.projectID && isTalk(route.id, client.getState().agents?.turnChats);
  const controller = chatController(client);
  if (!main && !route.projectID && route.id && route.id !== controller.getState().chatID) void controller.open(route.id);
  openChatPanel(main, route.projectID);
  history.leaveArea("chat");
}

export const ChatDock = guarded("ChatDock", ChatDockContent);
function ChatDockContent({ client, history, route, homePage }: { client: StoreClient; history: History; route: Route; homePage?: string | undefined }) {
  const controller = chatController(client);
  const { chats, list } = useChats(client);
  const [target, setTarget] = useState<PanelTarget>(() => ({ main: mainInPanel() }));
  const [open, setOpen] = useState(() => readNumber(OPEN_KEY, 0) === 1);
  // Nur wer das Panel eben geöffnet hat, will dort tippen. Kommt es beim Bereichswechsel (Chat → Library) oder beim Start
  // von selbst wieder, bleibt der Fokus im Bereich – sonst landen dessen Listenkürzel im Eingabefeld.
  const [asked, setAsked] = useState(false);
  const [width, setWidth] = useState(() => Math.min(MAX, Math.max(MIN, readNumber(WIDTH_KEY, 420))));
  const onPage = route.name === "chat";
  useEffect(() => { if (onPage) setAsked(false); }, [onPage]);
  // BSD-607: bliebe der Hauptspalte zu wenig Platz, schwebt das Panel über dem Inhalt (dockLayout.ts).
  const { width: shown, floats } = useChatDock(width);
  // Am Telefon gibt es kein Panel: Es läge über dem ganzen Schirm, und über einem Schirm aus SwiftUI bekäme es keinen Finger
  // (Elijá, 26.12.2026: „Ich komme hier nicht raus aus dem Screen“). Dort führt derselbe Weg in den Bereich Chat, mit dem Zurück jedes Schirms.
  const phone = useIsPhone();

  const visible = useSyncExternalStore(showAgentNode.subscribe, showAgentNode.get);
  const [node, setNode] = useState<{ route: Route; run?: string | undefined; reminder?: string | undefined }>();
  const outlet = useSyncExternalStore(homeConversation.subscribe, homeConversation.get);
  const inline = !!node && route.name === "home";
  const anchor = useNodePosition(!!node && !inline && !onPage && !phone, route, true);
  const openNode = useCallback((run?: string, reminder?: string) => {
    setTarget({ main: true });
    setNode({ route, run, reminder });
    setOpen(true);
    setAsked(true);
  }, [route]);

  const setOpenSaved = useCallback((v: boolean) => {
    setNode(undefined);
    setOpen(v);
    setAsked(v);
    write(OPEN_KEY, v ? "1" : "0");
  }, []);

  useLayoutEffect(() => {
    if (node && (!sameRoute(node.route, route) || phone)) setOpenSaved(false);
  }, [node, route, phone, setOpenSaved]);
  const talk = useCallback(() => {
    if (phone || document.hidden || !client.getState().ready || client.getState().status?.state === "readonly" || isGuest()) return;
    askToTalk(client, () => {
      if (onPage) history.navigate({ name: "chat", id: MAIN_CONVERSATION });
      else if (open) openChatPanel(true);
      else openNode();
    });
  }, [client, phone, onPage, open, history, openNode]);

  // A floating panel from a previous page must not cover Home when leaving
  // a full conversation. Keep intentional docking and wide split views.
  const atHome = route.name === "home" || (route.name === "page" && route.id === homePage);
  useLayoutEffect(() => {
    if (atHome && floats && open && !asked) setOpenSaved(false);
  }, [atHome, floats, open, asked, setOpenSaved]);

  const toChat = useCallback(() => {
    let left: () => void = () => undefined;
    const start = history.route;
    const go = () => { left(); if (history.route !== start) return; const id = controller.getState().chatID; history.navigate({ name: "chat", ...(id ? { id } : {}) }); };
    if (controller.getState().chatID) { go(); return; }
    // Eine Frage von woanders (`askBased`) legt ihren Chat eben erst an. Kommt keiner zustande, zeigt der Bereich, warum.
    const late = setTimeout(go, 1500), stop = controller.subscribe(() => { if (controller.getState().chatID) go(); });
    left = () => { clearTimeout(late); stop(); };
  }, [controller, history]);
  // Layout-Effekt wie bei der Taste unten: übernimmt im selben Commit von ChatDockLoading, was vor dem Laden verlangt wurde.
  useLayoutEffect(() => {
    const show = (v: boolean, next?: PanelTarget) => {
      if (phone) {
        if (v && next?.projectID) history.navigate({ name: "chat", projectID: next.projectID });
        else if (v && next?.main) history.navigate({ name: "chat", id: MAIN_CONVERSATION });
        else if (v) toChat();
        return;
      }
      if (next) setTarget(next);
      setOpenSaved(v);
    };
    const early = takeEarlyPanel();
    if (early) show(true, early.target);
    return onOpenChatPanel(show);
  }, [setOpenSaved, phone, toChat, history]);
  // BSD-168: der AI-Knopf in der Kopfzeile zeigt, ob das Panel gerade sichtbar ist.
  useEffect(() => setChatPanelOpen(open && !onPage && !phone), [open, onPage, phone]);

  usePanelReturn(route, open && !onPage && !phone);
  const expand = useCallback(() => {
    const id = target.main ? MAIN_CONVERSATION : controller.getState().chatID;
    const to: Route = target.projectID ? { name: "chat", projectID: target.projectID } : { name: "chat", ...(id ? { id } : {}) };
    if (open && !target.projectID) carryChatContext(to, history.route);
    history.navigate(to, { then: () => setOpenSaved(false) });
  }, [target, controller, history, open, setOpenSaved]);
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!phone && isTalkKey(e) && !openOverlay(document, "[role=menu], [role=dialog], [role=listbox]")) {
        e.preventDefault();
        if (!e.repeat) talk();
        return;
      }
      if (!isChatKey(e)) return;
      e.preventDefault();
      if (e.repeat) return;
      if (e.shiftKey && !phone) {
        if (onPage) dockChat(client, history, route);
        else expand();
      } else if (onPage) history.leaveArea("chat");
      else if (phone) expand();
      else setOpenSaved(!open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onPage, phone, route, history, client, expand, setOpenSaved, talk]);

  // BSD-607: Schwebendes Panel schließt wie die schwebende Seitenleiste (Sidebar.tsx) mit Escape und bei Klick
  // daneben; der AI-Knopf der Kopfzeile schaltet selbst.
  const floating = !inline && (floats || !!node) && open && !onPage;
  useEffect(() => {
    if (!floating && !inline) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // Eine Karte der Hülle rückte beim Schließen unter dem Zeiger weg, und ihr Knopf bekäme den Klick nicht.
      if (t?.closest(".chat-dock, .nf-layer, .shell-cards, [data-testid=topbar-ai], [role=menu], [role=dialog], [role=listbox]")) return;
      setOpenSaved(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || composing(e) || openOverlay(document, "[role=menu], [role=dialog], [role=listbox]")) return;
      e.preventDefault();
      setOpenSaved(false);
      if (node) requestAnimationFrame(() => document.querySelector<HTMLElement>(".agent-tab button")?.focus({ preventScroll: true }));
    };
    if (floating) document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onEsc);
    return () => { document.removeEventListener("pointerdown", onDown, true); document.removeEventListener("keydown", onEsc); };
  }, [floating, inline, node, setOpenSaved]);

  // Breite ziehen (Zeiger) oder mit den Pfeiltasten am Griff ändern.
  const drag = useRef<{ x: number; w: number } | undefined>(undefined);
  const resize = (w: number) => {
    const doc = document.documentElement;
    const v = Math.round(dockWidth(window.innerWidth, sidebarSpace(doc), Math.min(MAX, Math.max(MIN, w))));
    setWidth(v);
    write(WIDTH_KEY, String(v));
  };

  // Listen lassen am Ende Platz für den Knopf zum Hauptagenten (chat.css): Die letzte Zeile lässt sich darüber hinaus rollen.
  // Der Platz bleibt auch neben dem offenen Chat. Ginge er in dem Moment weg, in dem das Panel aufgeht, spränge der Inhalt,
  // und eine Tabelle würde zugleich höher und schmaler: Safari meldet dann „ResizeObserver loop“.
  useLayoutEffect(() => {
    if (onPage || phone || !visible || route.name === "home") return;
    const root = document.documentElement;
    root.dataset.agentButton = "";
    return () => { delete root.dataset.agentButton; };
  }, [onPage, phone, visible, route.name]);

  // Karten der Hülle stehen links vom offenen Panel statt über dem Eingabefeld (`.shell-cards`, styles.css).
  useLayoutEffect(() => {
    if (!open || onPage || phone || node) return;
    const { style } = document.documentElement;
    style.setProperty("--chat-space", `${shown}px`);
    return () => { style.removeProperty("--chat-space"); };
  }, [open, onPage, phone, shown, node]);

  if (onPage || phone) return null;
  // Geschlossen steht an seiner Stelle der Knopf zum Hauptagenten, auf jeder Seite (Elijá, 28.12.2026).
  if (!open) return visible ? <AgentButton client={client} route={route} onOpen={openNode} onTalk={talk} onDock={() => openChatPanel(true)} /> : null;
  const dock = (
    <aside ref={anchor} className="chat-dock" style={node ? undefined : { width: shown }} data-testid="chat-dock" data-node={node ? "" : undefined} data-home={inline ? "" : undefined} data-floating={floating || undefined}>
      {!node && <div
        className="chat-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize chat"
        aria-valuemin={MIN}
        aria-valuemax={MAX}
        aria-valuenow={shown}
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault();
          drag.current = { x: e.clientX, w: shown };
          document.documentElement.dataset.dragging = "";
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) resize(drag.current.w + drag.current.x - e.clientX);
        }}
        onPointerUp={() => { drag.current = undefined; delete document.documentElement.dataset.dragging; }}
        onPointerCancel={() => { drag.current = undefined; delete document.documentElement.dataset.dragging; }}
        onLostPointerCapture={() => { drag.current = undefined; delete document.documentElement.dataset.dragging; }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") resize(shown + 24);
          else if (e.key === "ArrowRight") resize(shown - 24);
        }}
      />}
      {/* Kommt die Ansicht nicht an, bleiben Panel, ⌘J und „Close“. */}
      <ViewBoundary area="Chat" close={() => setOpenSaved(false)}>
        <Suspense fallback={<div className="screen-loading" role="status" aria-label="Loading chat" />}>
          <ChatView client={client} controller={controller} chats={chats} list={list} onImport={() => client.chatImportLegacy().then((r) => r.length)} mode="panel" history={history} panelTarget={target} focusRun={node?.run} reminderID={node?.reminder} onDock={node ? () => openChatPanel(true) : undefined} quiet={!asked} onClose={() => setOpenSaved(false)} onToggleMode={expand} />
        </Suspense>
      </ViewBoundary>
    </aside>
  );
  if (inline) return outlet && createPortal(dock, outlet);
  return dock;
}

/** Vollseiten-Chat (Route #chat). */
export const ChatPage = guarded("ChatPage", ChatPageContent);
function ChatPageContent({ client, history, route = history.route }: { client: StoreClient; history: History; route?: Route }) {
  const controller = chatController(client);
  const { chats, list } = useChats(client);
  return (
    <Suspense fallback={<div className="screen-loading" role="status" aria-label="Loading chat" />}>
      <ChatView client={client} controller={controller} chats={chats} list={list} onImport={() => client.chatImportLegacy().then((r) => r.length)}
        mode="page" pageRoute={route} history={history} onToggleMode={() => dockChat(client, history, route)} />
    </Suspense>
  );
}
