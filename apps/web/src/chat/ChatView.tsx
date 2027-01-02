// BSD-159: der Chat – im rechten Panel (⌘J) und als Vollseite. Kopf mit Verlauf, neuem Chat, Einstellungen und
// Größe; darunter Verlauf, Einstellungen oder Gespräch; unten Warteschlange und Composer (Agent · Compute ·
// Permission). Zustand: ChatController (eins für Panel und Vollseite).
import { deviceDraft } from "../shell/composerDraft.js";
import { composing } from "../shell/composing.js";
import { EmptyDesk } from "../screens/Desk.js";
import { ChatSchedule, NativeSchedule, NativeScheduleWait, useScheduleForm } from "./ChatSchedule.js";
import { useChatScroll } from "./useChatScroll.js";
import { isGuest } from "../shell/guest.js";
import { useModel } from "../ai/model.js";
import { routeToHash } from "../shell/router.js";
import { ModelSetupButton, ModelState, useModelMissing } from "../components/ModelState.js";
import { ContextRing } from "./ContextRing.js";
import { contextReading } from "./contextReading.js";
import { GithubReview } from "./GithubReview.js";
import { HistoryButtons } from "../shell/AreaTopbar.js";
import { AreaActions } from "../shell/AreaActions.js";
import { ActivePane, AreaSection, AreaSidebar, useAreaSidebarShown } from "../shell/areaSidebar.js";
import { Highlight } from "../components/QuickFind.js";
import { useBackStep } from "../shell/backSteps.js";
import { copyText } from "../shell/copyText.js";
import { linkOf, objectAttr } from "../shell/objects.js";
import { chatDeleted } from "../shell/pageUndo.js";
import type { History, Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { useChatSearch } from "./useChatSearch.js";
import { useContext, useRef } from "react";
import { part } from "../shell/part.js";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Layout";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { hasAttachedDocument, isConversationTurn, isRunFinished, MAIN_CONVERSATION, soundsDecisive, type ChatInfo, type CliSession, type PermissionMode } from "@based/brain";
import { BasedInlineName, BasedInlineStatus, BasedMenu, type BasedMenuItem, BasedButton, BasedChip, BasedField, BasedIconButton, BasedNavRow, BasedPicker, BasedShowMore } from "@based/ui/astryx";
import { drawEverything, StatusCircle } from "@based/ui";
import { showMenu } from "@based/ui/native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { download } from "../shell/download.js";
import { chatToMarkdown, exportFileName, memoryTitle, parseChatCommand, parseSkillDraft, SKILL_DRAFT_SYSTEM, skillCommands, skillDraftPrompt, slashQuery, worksWithoutModel, type ChatCommand, type SkillDraft } from "./commands.js";
import { EditingBar, fillComposer, SaveSkillDialog, SlashMenu, useChatToast, useSlashMenu } from "./ChatTools.js";
import { jumpToBlock } from "../brain/jump.js";
import { CliChatList, CliChatView, cliKey } from "../coding/CliChats.js";
import type { CodingConnection } from "../coding/connection.js";
import { chatPictureRecipient, picturesFor } from "../components/PictureDraft.js";
import { documentsFor } from "../components/DocumentDraft.js";
import { Composer } from "../components/Composer.js";
import { BasedEmpty } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { keyLabel } from "../shell/keyHints.js";
import { AiSettingsSection, PERMISSIONS, QuickModelSetup } from "./AiSettingsSection.js";
import { DEFAULT_PERMISSION } from "./permissionChoices.js";
import { ModelPicker } from "./ModelPicker.js";
import { applyRow, modelChoices } from "./modelChoices.js";
import { aiConfig, splitModelRef, type AiConfig, type ProviderKind } from "./aiConfig.js";
import { BrainChatContext, BrainComposerBar, brainEventsByTurn, CitationLink, TurnBrainExtras, useCitedText } from "../brain/BrainChatUI.js";
import { brainChatOf } from "../brain/setup.js";
import { AnswerHooksContext, AnswerMarkdown, ChatMessages, usageLine, type AnswerHooks, type MessageActions } from "./ChatMessages.js";
import { attachedDocuments } from "./AttachedDocuments.js";
import { EditLost, RESEARCH_PREFIX, researchQuestion, type ChatController } from "./controller.js";
import { sameList, sameLists, useSame, useTranscript } from "./transcript.js";
import { dismissViewContext, restoreViewContext, subscribeViewContext, viewContextState } from "./viewContext.js";
import { keptDraft, keptEdit, useKeptDraft } from "./keptDraft.js";
import { CompareDialog } from "./CompareDialog.js";
import { PrivateActions } from "./PrivateActions.js";
import { ConnectedDevices } from "./ConnectedDevices.js";
import { pastedSecret, type PastedSecret, type SavedSecret, type SecretAsk } from "@based/brain/secrets";
import { SecretForm, useSecrets } from "../secrets/SecretForm.js";
import { secretsClient } from "../secrets/client.js";
import { ChatScope } from "./ChatScope.js";
import { showAgentNode } from "../shell/storage.js";
import { MainConversation } from "./MainConversation.js";
import { onOpenChatPanel, openChatPanel, type PanelTarget } from "./panel.js";
import { useCarriedContext } from "./chatTransfer.js";
import { useChatInput } from "./chatInput.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { chatDays } from "./chatDays.js";
import { useNow } from "../home/hooks.js";
import { groupChats, isTalk } from "./projectThread.js";
import { NativeChatName, NativeChats, NativeCliChat, NativeConversation, NativeSkill } from "../mobile/NativeChat.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { ArtifactDock, ArtifactMenu, ArtifactWorkspace } from "./ArtifactWorkspace.js";
import { answerSources } from "./artifacts.js";
import "./chat.css";

const ProjectChat = part(() => import("./ProjectChat.js").then((m) => m.ProjectChat));
const NO_SOURCES: readonly string[] = [];
/** Quellen und Zusätze gehören dem offenen Chat, nicht dem Gespräch mit dem Hauptagenten. */
const PLAIN_ANSWER: AnswerHooks = { useText: (text) => text };
const draftKeyOf = (chatID: string | undefined) => JSON.stringify(["chat", chatID]);

/**
 * „KI überall“: was der Chat von der offenen Ansicht mitbekommt – als Pille über dem Composer. Gedrückt heißt: geht
 * mit der nächsten Nachricht mit; abwählen gilt, bis etwas anderes offen ist.
 */
function ViewContextBar() {
  const s = useSyncExternalStore(subscribeViewContext, viewContextState);
  if (!s.context) return null;
  return (
    <div className="chat-context" role="group" aria-label="What Based sees" data-testid="chat-context">
      <BasedChip
        label={s.context.label} pressed={!s.dismissed} testID="chat-context-chip"
        tooltip={s.dismissed ? "Not sent with your message. Press to include it again." : s.context.key.startsWith("text:") ? "Based gets the text you marked. Press to leave it out." : "Based knows what you have open. Press to leave it out."}
        onChange={(on) => (on ? restoreViewContext() : dismissViewContext())}
      />
    </div>
  );
}

export type ChatPane = "chat" | "history" | "settings";

/** BSD-77: alte Chats der Mac-App (Datenbank „Sessions“) übernehmen – die alten Seiten bleiben unverändert. */
function ImportOldChats({ onImport }: { onImport: () => Promise<number> }) {
  const [done, setDone] = useState<string | undefined>();
  return (
    <div className="chat-import">
      <Button variant="ghost" label="Import old chats" tooltip="Bring over chats from the old Mac app. Its pages stay as they are." clickAction={async () => {
        const n = await onImport();
        setDone(n === 0 ? "No old chats found." : `Imported ${n} chat${n === 1 ? "" : "s"}.`);
      }} />
      {done ? <span className="t-meta" role="status">{done}</span> : null}
    </div>
  );
}

/** Was eine Zeile der Chat-Liste im Menü „…“ anbietet (Odysseus: Rename, Favorite, Export, Delete). */
export interface ChatRowActions {
  rename?: (c: ChatInfo) => void;
  /** Der Chat, dessen Name gerade in seiner Zeile geändert wird. */
  renaming?: { id: string; save: (name: string) => Promise<unknown>; close: () => void } | undefined;
  pin?: (c: ChatInfo) => void;
  copyLink?: (c: ChatInfo) => void;
  exportChat?: (c: ChatInfo) => void;
}

/** Die Chats sind noch nicht da: Sie laden, oder das ist gescheitert (`retry`). */
export interface ChatListState { retry?: (() => void) | undefined }

/** Suche über Titel und Kurzfassung (Odysseus durchsucht auch Inhalte; hier reicht, was die Liste schon hat). */
export function matchChats(chats: readonly ChatInfo[], query: string): ChatInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...chats];
  return chats.filter((c) => (c.title || "New chat").toLowerCase().includes(q) || (c.summary ?? "").toLowerCase().includes(q));
}

// Preserve a search across the area column, panel and the project thread, in this workspace only.
const chatSearch = new WeakMap<StoreClient, string>();
export function ChatHistoryList({ client, chats, list, active = {}, current, onOpen, onDelete, onImport, extra, actions = {} }: { client: StoreClient; chats: readonly ChatInfo[]; list?: ChatListState | undefined; /** Chats, in denen gerade gearbeitet wird. */ active?: Readonly<Record<string, "running" | "needs">>; current: string | undefined; onOpen: (id: string, message?: string) => void; /** Ohne: nur lesen. */ onDelete?: ((id: string) => void) | undefined; onImport?: () => Promise<number>; /** Weitere Gruppen unter den Chats (BSD-251: Gespräche aus Claude Code und Codex). */ extra?: React.ReactNode; actions?: ChatRowActions }) {
  const [query, setQuery] = useState(() => chatSearch.get(client) ?? "");
  // Die Suche ist ein Zeichen in der ersten Überschrift; das Feld kommt erst, wenn man sucht (Elijá 26.12.2026).
  const [searching, setSearching] = useState(() => chatSearch.has(client));
  useLayoutEffect(() => {
    if (searching) chatSearch.set(client, query);
    else chatSearch.delete(client);
  }, [client, query, searching]);
  const opener = useRef<HTMLSpanElement>(null);
  const [menuFor, setMenuFor] = useState<string>();
  // Bleibt die Liste offen stehen, rücken die Chats um Mitternacht von selbst unter „Yesterday“
  const now = useNow(60_000);
  // Wer gerade umbenennt, behält seine Zeile: eine neue Antwort schöbe sie sonst unter einen anderen Tag, und das Getippte wäre weg
  const editing = actions.renaming?.id;
  const held = useRef<ChatInfo>(undefined);
  if (held.current?.id !== editing) held.current = editing ? chats.find((c) => c.id === editing) : undefined;
  const { retry, attempt } = useRetry();
  const search = useChatSearch(client, query, false, undefined, attempt);
  const { runs, turnChats } = useSyncExternalStore(client.subscribe, client.getState).agents ?? {};
  const importer = <>{extra}{onImport ? <ImportOldChats onImport={onImport} /> : null}</>;
  if (chats.length === 0) return <>{list?.retry ? <LoadProblem what="your chats" retry={list.retry} /> : <p className="t-desc chat-history-empty" role={list ? "status" : undefined}>{list ? "Loading chats…" : "No chats yet."}</p>}{importer}</>;
  const { pinned, recent, agent } = groupChats(held.current ? chats.map((c) => (c.id === held.current!.id ? { ...c, updatedAt: held.current!.updatedAt, pinned: held.current!.pinned } : c)) : chats, runs ?? [], current, turnChats);
  // Der offene Chat steht immer in der Liste, auch wenn er weiter hinten liegt
  const reach = (list: readonly ChatInfo[], least: number) => Math.max(least, list.findIndex((c) => c.id === current) + 1);
  const openMenu = (c: ChatInfo, at: HTMLElement) => {
    setMenuFor(c.id);
    showMenu([
      ...(actions.rename ? [{ label: "Rename…", icon: "edit", run: () => actions.rename?.(c) }] : []),
      ...(actions.pin ? [{ label: c.pinned ? "Unpin" : "Pin to top", icon: "star", run: () => actions.pin?.(c) }] : []),
      ...(actions.copyLink ? [{ label: "Copy link", icon: "link", run: () => actions.copyLink?.(c) }] : []),
      ...(actions.exportChat ? [{ label: "Export as Markdown", icon: "export", run: () => actions.exportChat?.(c) }] : []),
      ...(onDelete ? [{ separator: true as const }, { label: "Delete", icon: "trash", danger: true, run: () => onDelete(c.id) }] : []),
    ], at, { label: c.title || "Chat", onClose: () => setMenuFor(undefined) });
  };
  const row = (c: ChatInfo) => (
    <div key={c.id} data-object={objectAttr("chat", c.id)}>
    {actions.renaming?.id === c.id ? <BasedInlineName label="Chat name" value={c.title || "New chat"} testID="chat-rename" onSave={actions.renaming.save} onClose={actions.renaming.close} /> : <ListItem
      label={c.title || "New chat"}
      {...(active[c.id] ? { description: active[c.id] === "needs" ? "Needs approval" : "Working…" } : {})}
      {...(active[c.id] ? { startContent: <StatusCircle state={active[c.id]!} size={16} /> } : {})}
      isSelected={c.id === current}
      onClick={() => onOpen(c.id)}
      endContent={
        <span onClick={(e) => e.stopPropagation()} className="chat-row-menu" data-open={menuFor === c.id ? "" : undefined}>
          <BasedIconButton label={`Actions for ${c.title || "chat"}`} tooltip={onDelete ? "Rename, pin, copy link, export, delete" : "Copy link, export"} icon={<Icon name="more" size={16} />} menu={{ expanded: menuFor === c.id }} testID="chat-row-menu" onClick={(el) => openMenu(c, el)} />
        </span>
      }
    />}
    </div>
  );
  const searchButton = <span ref={opener} className="chat-history-opener"><BasedIconButton label="Search chats" icon={<Icon name="search" size={16} />} onClick={() => setSearching(true)} /></span>;
  const closeSearch = () => { setQuery(""); setSearching(false); requestAnimationFrame(() => opener.current?.querySelector("button")?.focus()); };
  return (
    <>
    {searching ? (
      <div className="chat-history-search" onKeyDown={(e) => {
        // Beim Schreiben mit einer Eingabehilfe gehört Escape zu ihr
        if (e.key === "Escape" && !composing(e)) { e.preventDefault(); e.stopPropagation(); closeSearch(); }
      }} data-chat-results={search.hits.length ? "" : undefined}><BasedField type="search" label="Search chats" labelHidden autoFocus placeholder="Search chats" value={query} onChange={setQuery}
        onEnter={() => { const hit = search.hits[0]; if (hit) onOpen(hit.id, hit.message); }}
        onKeyDown={e => {
          if (composing(e) || e.key !== "ArrowDown" || !search.hits.length) return;
          e.preventDefault();
          e.currentTarget.closest(".chat-history-search")?.nextElementSibling?.querySelector<HTMLElement>("button, [tabindex]")?.focus();
        }} /><BasedIconButton label="Close search" icon={<Icon name="close" size={16} />} onClick={closeSearch} /></div>
    ) : null}
    {query.trim() ? search.loading ? <p role="status">Searching…</p> : search.error ? <LoadProblem what="chat results" retry={retry} />
      : !search.hits.length ? <p className="t-desc">No chat matches “{query.trim()}”.</p>
      : <div onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); closeSearch(); } }}><List density="compact">{search.hits.map(h => (
        <div key={JSON.stringify([h.id, h.message])} data-object={linkOf({ type: "chat", id: h.id, ...(h.message ? { block: h.message } : {}) })}>
        <ListItem label={<Highlight text={h.title || "New chat"} query={query} />}
          description={h.snippet ? <Highlight text={h.snippet} query={query} /> : undefined}
          onClick={() => onOpen(h.id, h.message)} />
        </div>
      ))}</List></div> : <BasedShowMore items={recent} limit={reach(recent, 12)} noun="chats">
      {(shown) => [...(pinned.length ? [{ label: "Pinned", chats: pinned }] : []), ...chatDays(shown, now)].map((g, i) => (
        <AreaSection key={g.label} label={g.label} action={i || searching ? undefined : searchButton}><List density="compact">{g.chats.map(row)}</List></AreaSection>
      ))}
    </BasedShowMore>}
    {/* Nur Mitschriften von Agenten: die Suche steht trotzdem da */}
    {searching || pinned.length || recent.length ? null : <AreaSection label="Your chats" action={searchButton}><p className="t-desc chat-history-empty">No chats yet.</p></AreaSection>}
    {query.trim() || !agent.length ? null : <BasedShowMore items={agent} limit={reach(agent, 0)} noun="transcripts">
      {(shown) => shown.length > 0 ? <AreaSection label="Agent transcripts"><List density="compact">{shown.map(row)}</List></AreaSection> : null}
    </BasedShowMore>}
    {importer}
    </>
  );
}

export interface ChatViewProps {
  client: StoreClient;
  history?: History;
  controller: ChatController;
  /** Alte Transkripte übernehmen; gibt die Zahl neuer Chats zurück. */
  onImport?: () => Promise<number>;
  chats: readonly ChatInfo[];
  list?: ChatListState | undefined;
  mode: "panel" | "page";
  pageRoute?: Route;
  panelTarget?: PanelTarget;
  focusRun?: string | undefined;
  reminderID?: string | undefined;
  onDock?: (() => void) | undefined;
  /** Das Panel ist von selbst da (Bereichswechsel, Start): das Eingabefeld holt sich den Fokus erst, wenn man hier etwas anfasst. */
  quiet?: boolean;
  onClose?: () => void;
  onToggleMode?: () => void;
  config?: AiConfig;
}

/** iPhone-App: was im Bereich Chat dastand, als man ihn zuletzt verließ, und zu welchem Eintrag im Verlauf es gehört. */
let left: { route: Route; pane: ChatPane; fromList: boolean } | undefined;

export function ChatView({ client, history, controller, chats, list, mode, pageRoute, panelTarget, focusRun, reminderID, onDock, quiet = false, onClose, onToggleMode, onImport, config = aiConfig() }: ChatViewProps) {
  const s = useSyncExternalStore(controller.subscribe, controller.getState);
  const ai = useSyncExternalStore(config.subscribe, config.getState);
  const [comparing, setComparing] = useState(false);
  /** How full the context of the main conversation is; only it knows its last turn. */
  const [talkFilled, setTalkFilled] = useState<string>();
  const [githubOpen, setGithubOpen] = useState(0);
  const [github, setGithub] = useState({ text: "", n: 0 });
  const [setupKind, setSetupKind] = useState<ProviderKind>();
  // In der iPhone-App zeichnet SwiftUI das Gespräch und die Liste (mobile/NativeChat.tsx). Der Bereich beginnt dort mit der Liste.
  // Kommt man mit „Zurück“ wieder (aus den Einstellungen, von einer Seite), steht da, was man verlassen hat (Astra F107).
  const native = mode === "page" && nativeScreens();
  const stood = native && left && left.route === history?.route ? left : undefined;
  const [pane, setPane] = useState<ChatPane>(() => stood?.pane ?? (native && history?.route.name === "chat" && !history.route.id ? "history" : "chat"));
  const [fromList, setFromList] = useState(stood?.fromList ?? pane === "history");
  const stands = useRef(left);
  useLayoutEffect(() => { if (native && history?.route.name === "chat") stands.current = { route: history.route, pane: pane === "settings" ? "chat" : pane, fromList }; });
  useEffect(() => () => { if (native) left = stands.current; }, [native]);
  // BSD-251: ein Gespräch aus Claude Code/Codex, das gerade statt eines Based-Chats gezeigt wird (nur lesen).
  const [cli, setCli] = useState<{ session: CliSession; connection: CodingConnection }>();
  const phone = useIsPhone();
  const route = mode === "page" ? pageRoute ?? history?.route : undefined;
  const destination = route?.name === "chat" ? route : undefined;
  const projectID = destination?.projectID ?? panelTarget?.projectID;
  const { ready, agents, status } = useSyncExternalStore(client.subscribe, client.getState);
  const talk = !projectID && !cli && (mode === "page" ? isTalk(destination?.id, agents?.turnChats) : !!panelTarget?.main);
  const active = useContext(ActivePane);
  const carried = useCarriedContext(active && !projectID && !cli ? destination : undefined);
  const context = mode === "panel" || carried ? <ViewContextBar /> : undefined;
  useEffect(() => mode === "panel" ? onOpenChatPanel((v, next) => {
    if (v && next) { setPane("chat"); setCli(undefined); }
  }) : undefined, [mode]);
  const t = useTranscript(s.events);
  const sources = useSame(useMemo(() => answerSources(t.items), [t]), sameList);
  const planner = useScheduleForm(), scheduled = planner.form, [scheduledIn, setScheduledIn] = useState<string>();
  const [jump, setJump] = useState<{ id: string; message?: string }>();
  const reading = pane === "chat" && !projectID && !cli && !talk && !s.loading;
  const { messages, away, latest, settle } = useChatScroll(s.chatID, reading, !!jump?.message, t.items, s.approvals.length > 0, client);
  const titles = useSyncExternalStore(client.subscribe, () => client.getState().titles);
  const titleOf = useCallback((id: string) => titles.get(id), [titles]);
  const show = useCallback((id: string, message?: string) => {
    setPane("chat");
    setCli(undefined);
    if (mode === "panel") openChatPanel();
    setJump({ id, ...(message ? { message } : {}) });
    void controller.open(id);
  }, [controller, mode]);
  const lastItem = t.items.at(-1);
  const unfinished = !s.running && !s.loading && lastItem?.kind === "assistant" && !lastItem.turn.done;
  const loadError = useSnapshot(client, "agents", ready && (mode === "page" || scheduled !== undefined || unfinished) && !agents);
  const view = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(mode === "panel");
  useEffect(() => {
    const el = view.current;
    if (!el || mode === "panel") return;
    const measure = () => setCompact(el.clientWidth < 640 || document.documentElement.hasAttribute("data-phone"));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mode, projectID]);
  const last = useRef(destination);
  useEffect(() => {
    const from = last.current;
    last.current = destination;
    if (!ready || !destination) return;
    if (destination.projectID) { setPane("chat"); setCli(undefined); return; }
    if (!destination.id) {
      // Zurück auf einen Schritt, in dem noch kein Chat offen war.
      if (from?.id && !destination.projectID && controller.getState().chatID) controller.freshChat();
      return;
    }
    if (isTalk(destination.id, client.getState().agents?.turnChats)) { setPane("chat"); setCli(undefined); return; }
    // Zurück und Vor führen auf den Chat aus der Adresse; steht er schon da, bleibt er, wie er ist.
    if (destination.message || controller.getState().chatID !== destination.id) show(destination.id, destination.message);
    if (destination.message) history?.navigate({ name: "chat", id: destination.id }, { replace: true });
  }, [ready, destination, history, show, controller, client]);
  // Jeder Chat ist ein Schritt im Verlauf (25.12.2026). Vorher schreibt der offene sich in seinen Eintrag, damit Zurück ihn wiederfindet.
  // In der iPhone-App führt „Zurück“ im Gespräch zur Liste: dort bleibt der Bereich ein einziger Schritt.
  const step = useCallback((to: Route) => {
    if (mode === "panel" || !history || history.route.name !== "chat") return;
    if (native) { history.navigate(to, { replace: true }); return; }
    const id = controller.getState().chatID;
    if (id && history.route.id !== id && !history.route.projectID && !isTalk(history.route.id, client.getState().agents?.turnChats)) history.navigate({ name: "chat", id }, { replace: true });
    history.navigate(to);
  }, [history, controller, native, client, mode]);
  const openTalk = useCallback(() => {
    setPane("chat");
    setCli(undefined);
    if (mode === "panel") openChatPanel(true); else step({ name: "chat", id: MAIN_CONVERSATION });
  }, [mode, step]);
  const openHit = useCallback((id: string, message?: string) => {
    if (isTalk(id, client.getState().agents?.turnChats)) { openTalk(); return; }
    // Auch wer in der Liste den Chat antippt, der ohnehin noch offen war, steht danach in ihm.
    if (native || talk || projectID || id !== controller.getState().chatID) step({ name: "chat", id });
    show(id, message);
  }, [controller, native, step, show, talk, projectID, openTalk, client]);
  // Neuer, abgezweigter oder gelöschter Chat: die Adresse zeigt weiter das, was offen ist.
  // Nur wenn der Chat wechselt; wechselt die Adresse, öffnet der Effekt oben.
  const opened = useRef(s.chatID);
  useEffect(() => {
    if (opened.current === s.chatID) return;
    // Ein offenes „Schedule task“ gehört zu dem Chat, aus dem es kam: Dort steht es mit dem Geschriebenen wieder da.
    if (!opened.current) setScheduledIn((chat) => chat ?? s.chatID);
    opened.current = s.chatID;
    const at = mode === "page" ? history?.route : undefined, id = controller.getState().chatID;
    if (at?.name === "chat" && !at.projectID && at.id !== id && !isTalk(at.id, client.getState().agents?.turnChats)) history!.navigate({ name: "chat", ...(id ? { id } : {}) }, { replace: true });
  }, [s.chatID, mode, history, controller, client]);
  useEffect(() => {
    if (!jump?.message || jump.id !== s.chatID || s.loading) return;
    // Die Marke von /compact steht im Verlauf, ist aber keine Nachricht.
    const index = t.items.filter(item => item.kind === "user" || !item.turn.compacted).findIndex(item => item.id === jump.message);
    const frame = requestAnimationFrame(() => {
      drawEverything(); // die Stelle wird abgezählt: dafür müssen alle Nachrichten dastehen
      const row = messages.current?.querySelectorAll<HTMLElement>('[data-testid="user-message"], [data-testid="assistant-message"]')[index];
      if (row) {
        row.tabIndex = -1;
        row.focus({ preventScroll: true });
        row.scrollIntoView({ block: "center" });
      }
      setJump(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [jump, s.chatID, s.loading, t]);
  const info = chats.find((c) => c.id === s.chatID);
  const title = talk ? "Main agent" : cli ? cli.session.title || "Untitled" : info?.title || (t.items[0]?.kind === "user" ? researchQuestion(t.items[0].text) ?? t.items[0].text : "") || "New chat";
  const cliList = (after?: () => void) => <CliChatList current={cli ? cliKey(cli.session) : undefined} onOpen={(session, connection) => { setCli({ session, connection }); after?.(); }} />;
  const total = usageLine(t.usage);
  const brain = brainChatOf(controller);
  const brainEvents = useSame(useMemo(() => brainEventsByTurn(s.events), [s.events]), sameLists);
  const answerHooks = useMemo<AnswerHooks>(() => (brain ? {
    useText: useCitedText,
    Link: CitationLink,
    turnExtras: (n) => {
      const ev = brainEvents.get(n);
      return ev ? <TurnBrainExtras events={ev} brain={brain} /> : null;
    },
  } : { useText: (x: string) => x }), [brain, brainEvents]);

  useEffect(() => {
    if (!ai.loaded && !config.getState().loaded) void config.load();
  }, [ai.loaded, config]);

  // Gesprächsführung nach Odysseus: Slash-Befehle, Bearbeiten, Umbenennen, Export.
  // Panel und Vollseite sind dasselbe Gespräch: „Open as page“ nimmt den angefangenen Text mit.
  const draftKey = draftKeyOf(s.chatID);
  const untouched = useRef(quiet);
  if (!quiet) untouched.current = false;
  const touch = () => { untouched.current = false; };
  const inputID = `chat-input-${mode}`;
  const [draft, setDraft] = useState("");
  /** Was gerade im Feld steht, auch zwischen zwei Zeichnungen. */
  const typed = useRef("");
  /** Die Nachricht Nummer `n`, wie sie hier gezeichnet ist (`now`: wie sie jetzt im offenen Chat steht). */
  const askedAt = (n: number, now = false) => {
    const asked = (now ? controller.getState() : s).events.filter((e) => e.type === "userMessage")[n - 1] as { text: string; at?: number } | undefined;
    return asked && { text: asked.text, at: asked.at };
  };
  /** Gibt es die Nachricht noch, an der der Knopf oder das offene Menü hing? Sonst träfe ihre Nummer eine fremde. */
  const held = (n: number) => {
    const was = askedAt(n), is = askedAt(n, true);
    if (was && is && controller.getState().chatID === s.chatID && was.at === is.at && was.text === is.text) return true;
    toast.show("This chat has changed since. Nothing was done.");
    return false;
  };
  /** Die Änderung, die gerade gespeichert wird: was im Feld davon abweicht, kam danach. */
  const sent = useRef<{ chatID: string | undefined; text: string; /** Die Nachricht gibt es nicht mehr: Der ganze Text bleibt. */ lost?: boolean }>(undefined);
  /** Beim Löschen des Chats gesendet: Der Text gehört danach in den neuen. */
  const orphan = useRef("");
  const onDraft = (text: string) => {
    typed.current = text; setDraft(text); brain?.setDraft(text);
    const asked = controller.getState().chatID === s.chatID ? controller.editedMessage : undefined;
    if (asked) keptEdit(s.chatID, asked).write(text === asked.text ? "" : text);
  };
  // Skills als Vorlagen im Slash-Menü: bei jedem Öffnen frisch aus dem Agent Brain.
  const [skillItems, setSkillItems] = useState<ChatCommand[]>([]);
  const slashOpen = slashQuery(draft) !== undefined;
  useEffect(() => {
    if (slashOpen && brain) void brain.client.skills().then((k) => setSkillItems(skillCommands(k)), () => undefined);
  }, [slashOpen, brain]);
  const slash = useSlashMenu(draft, skillItems);
  const [skillDraft, setSkillDraft] = useState<SkillDraft>();
  const [renaming, setRenaming] = useState<{ id: string; title: string; at: "row" | "title" }>();
  const saveName = (name: string) => controller.rename(name, renaming!.id);
  const endRename = () => setRenaming(undefined);
  const toast = useChatToast();
  const writable = ready && status.state !== "readonly" && !isGuest();
  const schedule = (text: string) => {
    if (isGuest() || status.state === "readonly") return toast.show("Scheduling needs a writable workspace.");
    const command = parseChatCommand(text);
    planner.open(command?.name === "schedule" ? command.arg : researchQuestion(text) ?? text.trim(), () => setScheduledIn(s.chatID));
  };
  /** Das Formular ist offen und gehört hierher. Sonst wartet es verborgen: Was darin steht, ginge mit ihm verloren. */
  const scheduling = scheduled !== undefined && scheduledIn === s.chatID;
  // Die Rückfrage zu privaten Angaben gilt dem Chat, in dem sie gestellt wurde.
  useEffect(() => () => brain?.dismissPrivacyCheck(), [brain, s.chatID]);
  /** Die letzte Antwort ist gescheitert: „/retry“ geht denselben Weg wie der Knopf daneben und behält, was schon getan ist. */
  const lastFailed = lastItem?.kind === "assistant" && ((!!lastItem.turn.error && !lastItem.turn.stopped) || unfinished);
  const lastUser = t.items.filter((i) => i.kind === "user").length;
  const exportChat = useCallback(async (c: { id: string; title: string }) => {
    const events = await controller.eventsOf(c.id);
    download({ name: exportFileName(c.title), mime: "text/markdown", data: new TextEncoder().encode(chatToMarkdown(c.title, events)), summary: "" });
  }, [controller]);
  /** Warum sich der Verlauf gerade nicht ändern lässt; sagt es und gibt dann `true`. */
  const blocked = () => {
    const why = status.state === "readonly" || isGuest() ? "This workspace is read-only."
      : s.loading ? "This chat is still loading." : s.running || s.compacting ? "Wait until Based has finished." : undefined;
    if (why) toast.show(why);
    return !!why;
  };
  const startEdit = (ordinal: number) => {
    if (blocked() || !held(ordinal)) return;
    if (hasAttachedDocument(askedAt(ordinal)?.text ?? "")) return toast.show("Start a new message to change an attachment.");
    const text = controller.edit(ordinal);
    if (text === undefined) return;
    sent.current = undefined;
    if (s.editing === undefined && typed.current.trim()) keptDraft(s.chatID).write(typed.current);
    fillComposer(inputID, keptEdit(s.chatID, askedAt(ordinal)!).read() || text);
  };
  // Erst leeren, dann beenden: Danach legt `useKeptDraft` den Text von vorher ins Feld, das darf nichts mehr leeren.
  const cancelEdit = () => { sent.current = undefined; fillComposer(inputID, ""); controller.cancelEdit(); };
  // Was vor dem Bearbeiten im Feld stand, kommt danach zurück.
  useKeptDraft(s.chatID, inputID, s.editing !== undefined || s.loading, cli ? "cli" : talk ? "talk" : pane,
    () => sent.current && sent.current.chatID === s.chatID && (sent.current.lost || typed.current !== sent.current.text) ? typed.current.trim() : "");
  const report = (p: Promise<unknown>) => void p.catch((e: unknown) => toast.show(e instanceof Error ? e.message : String(e)));
  const deleteChat = (id: string) => report(controller.remove(id).then(({ step, open }) => {
    deviceDraft(draftKeyOf(id)).leaveDevice();
    const text = orphan.current;
    orphan.current = "";
    // Das Feld des neuen Chats gibt es erst nach dem nächsten Zeichnen.
    if (open && text) requestAnimationFrame(() => { if (!controller.getState().chatID && !typed.current.trim()) fillComposer(inputID, text); });
    if (step) chatDeleted(step, open ? () => void controller.open(id) : undefined, async () => (await controller.remove(id)).step);
  }));
  const rowActions: ChatRowActions = {
    ...(writable ? { rename: (c: ChatInfo) => setRenaming({ id: c.id, title: c.title, at: "row" }), pin: (c: ChatInfo) => report(controller.setPinned(!c.pinned, c.id)) } : {}),
    renaming: renaming?.at === "row" ? { id: renaming.id, save: saveName, close: endRename } : undefined,
    copyLink: c => void copyText(linkOf({ type: "chat", id: c.id })).then(ok => toast.show(ok ? "Link copied." : "Could not copy link.")),
    exportChat: (c) => report(exportChat(c)),
  };
  /** Eine Zeile des Slash-Menüs: Befehl ins Feld, Skill als Chip auf die nächste Nachricht. */
  const pickCommand = (c: ChatCommand) => {
    const k = c.skill;
    if (k && brain) {
      fillComposer(inputID, "");
      // Das leere Feld setzt die Chips zurück; der Skill kommt danach.
      setTimeout(() => brain.swapChip(undefined, k), 0);
      return;
    }
    fillComposer(inputID, `/${c.name}${c.hint ? " " : ""}`);
  };
  /** „Save as skill…“: das Modell schreibt einen Entwurf, der Mensch prüft ihn im Dialog. */
  const skillRun = useRef(0);
  const [skillIn, setSkillIn] = useState<string>();
  const draftSkill = async (ordinal: number, shown?: string) => {
    // Zwei Entwürfe zugleich: Der zuletzt verlangte zählt, ein später Rest überschreibt ihn nicht.
    const run = ++skillRun.current, chat = s.chatID;
    const user = controller.userText(ordinal) ?? "";
    const answer = shown ?? controller.answerText(ordinal) ?? "";
    toast.show("Drafting a skill from this answer…");
    const write = await controller.maskedWrite({ redacted: controller.getState().events.some((e) => e.type === "redaction") });
    const text = await write(SKILL_DRAFT_SYSTEM, skillDraftPrompt(researchQuestion(user) ?? user, answer), new AbortController().signal).catch((e: unknown) => { if (run !== skillRun.current) return undefined; throw e; });
    if (run !== skillRun.current || text === undefined) return;
    // Wer inzwischen woanders schreibt, bekommt kein Fenster darüber: Der Entwurf wartet in seinem Chat.
    toast.show(controller.getState().chatID === chat ? undefined : "Your skill draft is ready in the chat it came from.");
    setSkillIn(chat);
    setSkillDraft(parseSkillDraft(text, researchQuestion(user) ?? user));
  };
  const fork = (ordinal?: number) => report(controller.fork(ordinal).then((r) => { if (r && !r.opened) toast.show("The copy is in your chats."); }));
  const saveAsPage = async (ordinal: number, shown?: string) => {
    const r = await controller.saveAnswerAsPage(ordinal, shown);
    toast.show(`Saved as page “${r.title}” in Private.`);
    if (r.id && mode === "panel") jumpToBlock(r.id);
  };
  /** Ein Slash-Befehl; `false` = kein Befehl, der Text geht als Nachricht raus. */
  const runCommand = (text: string): boolean => {
    const cmd = parseChatCommand(text);
    if (!cmd) return false;
    if (["retry", "shorter", "simpler", "edit", "compact", "fork"].includes(cmd.name) && blocked()) return true;
    if (["rename", "pin"].includes(cmd.name) && !writable) { toast.show("This workspace is read-only."); return true; }
    const needsChat = (f: () => void) => (s.chatID ? f() : toast.show("Nothing to do in an empty chat."));
    switch (cmd.name) {
      case "artifact":
        if (cmd.arg) return false; // Normal submit path, including approval and privacy checks.
        toast.show("Describe what to build after /artifact, for example /artifact a travel budget calculator.");
        break;
      case "new": step({ name: "chat" }); controller.freshChat(); setCli(undefined); setPane("chat"); break;
      case "retry": if (lastUser) report(lastFailed ? controller.retry() : controller.rewrite(lastUser, "again")); else toast.show("No answer to write again."); break;
      case "shorter": case "simpler": if (lastUser) report(controller.rewrite(lastUser, cmd.name)); else toast.show("No answer to rewrite."); break;
      // Das Feld leert sich nach dem Befehl; die Nachricht kommt danach hinein.
      case "edit": if (lastUser) setTimeout(() => startEdit(lastUser), 0); else toast.show("No message to edit."); break;
      case "compact": needsChat(() => report(controller.compact().then((n) => toast.show(n ? `Summarized ${n} ${n === 1 ? "turn" : "turns"}. Based now works from the summary.` : "Nothing new to summarize.")))); break;
      case "fork": needsChat(() => fork()); break;
      case "rename": needsChat(() => (cmd.arg ? report(controller.rename(cmd.arg)) : setRenaming({ id: s.chatID!, title: info?.title ?? title, at: "title" }))); break;
      case "pin": needsChat(() => report(controller.setPinned(!info?.pinned).then(() => toast.show(info?.pinned ? "Unpinned." : "Pinned to the top of your chats.")))); break;
      case "export": needsChat(() => report(exportChat({ id: s.chatID!, title }))); break;
      case "model": {
        const want = cmd.arg.toLowerCase();
        const rows = modelChoices(config);
        const row = rows.find(r => r.id.toLowerCase() === want || r.label.toLowerCase() === want || r.level === want);
        if (!row || row.api) {
          requestAnimationFrame(openModelPicker);
        } else {
          applyRow(config, row, config.activeModel()?.ref);
          toast.show("Model: " + row.label + ".");
        }
        break;
      }
      case "chats": setPane("history"); break;
      case "research":
        if (cmd.arg) return false; // Wie eine Nachricht, samt Rückfrage zu privaten Angaben.
        toast.show("Write your question after /research, for example: /research best CRM for a small agency"); break;
      case "remember":
        if (!brain) toast.show("Memories need the Agent Brain. Turn it on in Settings → Skills & memories.");
        else if (!cmd.arg) toast.show("Write what Based should remember after /remember.");
        else brain.client.saveOwn({ title: memoryTitle(cmd.arg), kind: soundsDecisive(cmd.arg) ? "Decision" : "Notes", body: brain.memoryWithSource(cmd.arg) }).then(() => toast.show("Remembered. Based uses this in every chat."), (e: unknown) => {
          toast.show(e instanceof Error ? e.message : String(e));
          // Nicht gespeichert: der Text kommt zurück, wenn inzwischen nichts anderes dasteht.
          if (!typed.current && controller.getState().chatID === s.chatID) fillComposer(inputID, text);
        });
        break;
      case "memories":
        if (!brain) toast.show("Memories need the Agent Brain. Turn it on in Settings → Skills & memories.");
        else report(brain.client.status().then((st) => (st.memoriesID ? jumpToBlock(st.memoriesID) : toast.show("No memories yet. Use /remember to add one."))));
        break;
    }
    return true;
  };

  const models = config.models().filter((m) => m.usable);
  const localModel = models.find((m) => config.isLocal(m));
  const [submitRequest, setSubmitRequest] = useState(0);
  const modelState = useModel(config);
  const serverMissing = !s.ready && !modelState.ready && config.serverModel() !== undefined;
  const openModelPicker = () => {
    const trigger = view.current?.querySelector<HTMLButtonElement>(".composer-bar .based-quick-trigger");
    if (trigger) trigger.click();
    else openModelSettings();
  };
  const offline = serverMissing && !modelState.checking && modelState.settings === "sync";
  // In der iPhone-App ist das ein Schirm der Einstellungen, zurück geht es in das Gespräch (Elijá 26.12.2026: Hier stand die Fassung vom Desktop samt Schreibfeld).
  const chatSettings = () => {
    const target = { name: "settings", page: "agents" } as const;
    if (!native) setPane("settings");
    else if (history) history.navigate(target);
    else window.location.hash = routeToHash(target);
  };
  const openModelSettings = () => {
    if (offline) {
      if (mode === "panel") onClose?.();
      window.location.hash = routeToHash({ name: "settings", page: "sync" });
    } else chatSettings();
  };
  const preferred = (ai.settings.model ? splitModelRef(ai.settings.model)?.kind : undefined)
    ?? (!modelState.ready && /codex/i.test(modelState.fix) ? "chatgpt" : !modelState.ready && /claude/i.test(modelState.fix) ? "claude" : undefined);
  const permissionOptions = PERMISSIONS.map((p) => ({ id: p.mode, label: p.name, short: p.short, description: p.desc, icon: <Icon name={p.mode === "free" ? "free" : p.mode === "ask" || p.mode === "plan" ? "ask" : "perm"} size={16} /> }));
  const pickPermission = (name: string) => { const p = PERMISSIONS.find((x) => x.name === name); if (p) config.setPermission(p.mode as PermissionMode); };
  const permissionName = PERMISSIONS.find((p) => p.mode === ai.settings.permission)?.name ?? "Ask before edits";

  // Ohne Modell steht die Einrichtung einmal da: über dem Feld, neben der Modellwahl (25.12.2026). Vorher sagten es die
  // Mitte, ein Hinweis und die Wahl zugleich.
  const modelMissing = useModelMissing(config) && !s.ready && !models.length;
  const needsSetup = !s.ready && mode === "page" && !compact && !serverMissing && !s.error && !modelState.checking && !models.length;
  const empty = s.ready || needsSetup ? <BasedEmpty figure={<EmptyDesk area="chat" />} headingLevel={2} title="Ask Based" /> : null;

  const showSettings = pane === "settings";
  const wasSettings = useRef(false);
  useEffect(() => {
    if (showSettings) view.current?.querySelector<HTMLElement>(".chat-main .chat-scroll")?.focus();
    else if (wasSettings.current && !cli && !document.documentElement.hasAttribute("data-phone")) {
      view.current?.querySelector<HTMLTextAreaElement>(".chat-composer textarea")?.focus();
    }
    if (!showSettings) setSetupKind(undefined);
    wasSettings.current = showSettings;
  }, [showSettings, cli]);
  const sideShown = useAreaSidebarShown();
  const historyToggle = mode === "panel" || (!sideShown && (compact || !!projectID));
  const showHistory = (historyToggle || native) && pane === "history";
  useBackStep(mode === "page" && (showSettings || showHistory && !native), () => setPane("chat"));
  useEffect(() => {
    if (pane !== "history" || historyToggle || native) return;
    setPane("chat");
    const side = sideShown ? document.querySelector("[data-testid=area-sidebar]") : view.current;
    // Das Suchfeld gibt es erst nach einem Klick auf die Lupe; es nimmt den Fokus dann selbst.
    const field = side?.querySelector<HTMLInputElement>(".chat-history-search input");
    if (field) field.focus(); else side?.querySelector<HTMLElement>(".chat-history-opener button")?.click();
  }, [pane, historyToggle, sideShown, native]);
  // Ein Lauf eines Agenten schreibt sein Transkript selbst; dort ist eine Antwort ohne Ende nicht abgebrochen.
  const ownedByRun = (agents?.runs ?? []).some(r => r.data.chatID === s.chatID && r.data.kind !== "chat");
  const elsewhere = chats.find(c => c.id !== s.chatID && s.active[c.id] === "needs");
  const chooseProject = (id: string) => {
    setPane("chat");
    setCli(undefined);
    if (mode === "panel") openChatPanel(false, id || undefined);
    else step(id ? { name: "chat", projectID: id } : { name: "chat" });
  };
  const scope = history && !showSettings && !showHistory && !cli && !talk
    ? <ChatScope snap={agents} history={history} onChoose={chooseProject} /> : null;
  const nothingNew = !projectID && !cli && !talk && pane === "chat" && t.items.length === 0 && !s.chatID;
  /** Sendet eine Nachricht oder führt den Befehl aus. `false`: Der Text bleibt im Feld stehen. */
  const sPictureScope = controller.pictureScope;
  const pictures = writable && s.editing === undefined ? picturesFor(sPictureScope) : undefined;
  const documents = pictures && documentsFor(pictures);
  const [picturePage, setPicturePage] = useState<object>();
  const reviewing = native && reading && pictures && picturePage === sPictureScope;
  useChatInput(client, draftKey, inputID, reading && (!native || !!reviewing));
  const reviewPictures = (text: string) => {
    if (controller.pictureScope !== sPictureScope || deviceDraft(draftKey).read() !== text) {
      toast.show("The draft changed. Check your message and try again.");
      return;
    }
    setPicturePage(sPictureScope);
  };
  const closePictures = () => {
    // Das Textfeld würde beim Wechsel die noch nicht bestätigte Bildunterschrift erneut laden.
    if (pictures?.snapshot().busy || documents?.snapshot().busy) return toast.show("Attachments are still being processed. Try again in a moment.");
    setPicturePage(undefined);
  };
  const submit = (written: string): false | void | Promise<void> => {
    setPane("chat");
    if (pictures && pictures.snapshot().busy && pictures.snapshot().caption === undefined) return false;
    const images = pictures?.snapshot().images;
    const attached = hasAttachedDocument(written);
    const recipient = chatPictureRecipient(config.activeModel());
    if ((images?.length && !pictures?.matches(recipient)) || (documents && !documents.matches(recipient))) {
      toast.show("Recipient or model changed. Review the attachments before sending.");
      return false;
    }
    if ((images?.length || attached) && (controller.pictureScope !== sPictureScope || written.trimStart().startsWith("/") || controller.deleting)) {
      toast.show("Send attachments as a regular message in this chat.");
      return false;
    }
    const cmd = parseChatCommand(written);
    const text = cmd?.name === "research" && cmd.arg ? RESEARCH_PREFIX + cmd.arg : written;
    if (parseChatCommand(text)?.name === "schedule") { slash.dismiss(); schedule(text); return false; }
    const editing = s.editing === undefined ? undefined : controller.editedMessage ?? askedAt(s.editing);
    if (runCommand(text)) { if (editing) keptEdit(s.chatID, editing).write(""); return; }
    if (status.state === "readonly") { toast.show("This workspace is read-only."); return false; }
    if (config.needsApproval()) return false;
    if (controller.deleting) { orphan.current = written; toast.show("This chat is being deleted. Your text moves to a new one."); return false; }
    // Ein Schlüssel im Klartext stünde für immer im Verlauf und beim Anbieter: einmal anhalten, dann entscheidet der Mensch.
    const found = pasted.ok === written ? undefined : pastedSecret(written);
    // Wird geschwärzt, geht der Wert ohnehin nicht hinaus.
    const mind = brain?.getState(), covered = !!found && (brain?.settings.getState().redact.enabled || mind?.redactOnce) && mind?.sensitive.some((d) => d.value.includes(found.value));
    if (found && !covered) { setPasted({ text: written, found }); return false; }
    setPasted({});
    if (s.editing !== undefined && s.running) { toast.show("Based is still answering. Send your edit when it’s done."); return false; }
    // BSD-184: Privacy-Check (opt-in) – mit Treffern erst wählen lassen.
    // Eine Recherche läuft immer über das eingestellte Modell, nicht über das je Aufgabe gewählte.
    if (brain && !brain.gate(text, controller.reach(!images?.length && !attached && researchQuestion(text) === undefined ? text : undefined))) return false;
    // Eine bearbeitete Nachricht bleibt im Feld, bis die neue Fassung gespeichert ist.
    if (s.editing !== undefined) {
      sent.current = { chatID: s.chatID, text: written };
      return controller.sendEdit(text, brain?.captureSend(text)).then(() => { if (editing) keptEdit(s.chatID, editing).write(""); }, (e: unknown) => {
        // Die Nachricht gibt es nicht mehr. Der Text bleibt im Feld und geht beim nächsten Senden als neue hinaus.
        if (e instanceof EditLost && sent.current) {
          sent.current.lost = true;
          if (editing) keptEdit(s.chatID, editing).write("");
          controller.cancelEdit();
        }
        throw e;
      });
    }
    if (images?.length) return controller.sendPictures(text, images, brain?.captureSend(text));
    if (attached) return controller.sendDocuments(text, brain?.captureSend(text));
    void controller.send(text, brain?.captureSend(text));
  };
  /** Das Feld der iPhone-App leert sich sofort: Scheitert das Bearbeiten, kommt der Text zurück. Steht dort schon anderes, holt ihn „Edit message“. */
  const submitNative = (text: string): false | void => {
    // Nach einem Layoutwechsel kann am selben Entwurf noch ein Bild hängen. Das reine Textfeld zeigt es nicht.
    const pending = pictures?.snapshot();
    if (pending && (pending.busy || pending.rejected || pending.images.length || documents?.snapshot().files.length)) {
      toast.show("Choose “Add or review pictures” from the + menu before sending.");
      return false;
    }
    const editing = s.editing, asked = editing === undefined ? undefined : controller.editedMessage ?? askedAt(editing);
    const job = submit(text);
    if (!(job instanceof Promise)) return job;
    report(job.catch((e: unknown) => {
      const now = controller.getState(), lost = e instanceof EditLost;
      if (asked && !lost) keptEdit(s.chatID, asked).write(text);
      if (now.chatID === s.chatID && (lost || now.editing === editing || controller.editedMessage?.at === asked?.at) && !typed.current.trim()) fillComposer(inputID, text);
      throw e;
    }));
  };
  const startNew = () => { if (mode === "panel") openChatPanel(); step({ name: "chat" }); controller.freshChat(); setCli(undefined); setPane("chat"); };
  // Create → „New AI chat“ fängt immer einen neuen an, statt im letzten weiterzuschreiben (Astra, 27.12.2026, M209).
  useCreateIntent("chat", () => { if (!nothingNew) startNew(); }, ready && mode === "page");
  const secrets = useSecrets(), canHandOver = secrets.available && secrets.manage && writable;
  const [pasted, setPasted] = useState<{ text?: string; found?: PastedSecret; /** Mit diesem Text ausdrücklich senden. */ ok?: string }>({});
  const [handing, setHanding] = useState<{ value?: string; from?: string; /** Antwort auf die Bitte eines Agenten (iPhone-App; im Web steht das Feld im Verlauf). */ ask?: SecretAsk }>();
  const sendAnyway = () => { setPasted({ ok: pasted.text! }); setSubmitRequest((n) => n + 1); };
  const handedOver = (names: readonly string[]) => { controller.ask(`${names.map((n) => `“${n}”`).join(" and ")} ${names.length === 1 ? "is" : "are"} saved. Go on.`); };
  const closeHanding = () => setHanding(undefined);
  const handed = (saved: SavedSecret) => {
    // Der Schlüssel verschwindet erst aus dem Entwurf, wenn er sicher liegt; an seiner Stelle steht sein Name.
    if (handing?.value && handing.from) fillComposer(inputID, handing.from.replace(handing.value, () => `“${saved.label}”`));
    setPasted({}); closeHanding();
    if (handing?.ask) return handedOver([saved.label]);
    toast.show(`Saved “${saved.label}”. Agents can use it by this name.`);
  };
  const pastedNote = pasted.found && pasted.text === draft ? `This message contains ${pasted.found.kind === "API key" ? "an API key" : "a private key"}. The AI and the chat history would keep it.` : undefined;
  const storePasted = canHandOver && pasted.found ? () => setHanding({ value: pasted.found!.value, from: pasted.text! }) : undefined;
  const resumable = !!agents && !ownedByRun && writable;
  const messageActions: MessageActions = { ...(writable ? { schedule } : {}), busy: s.running || !!s.compacting || !writable, edit: startEdit, rewrite: (n, kind, shown) => { if (held(n)) report(controller.rewrite(n, kind, shown)); },
    ...(writable ? { fork: (n: number) => { if (held(n)) fork(n); }, handedOver, savePage: (n: number, shown?: string) => { if (held(n)) report(saveAsPage(n, shown)); }, ...(brain ? { saveSkill: (n: number, shown?: string) => { if (held(n)) report(draftSkill(n, shown)); } } : {}) } : {}) };
  // Neben dem Inhalt steht über dem Gespräch mit dem Hauptagenten nur, was dazu gehört; die anderen Chats führt „More“.
  const inTalk = talk && mode === "panel" && !showHistory;
  const own = !cli && !talk;
  const filled = pane !== "chat" || cli || s.loading ? undefined : talk ? talkFilled : contextReading(s.events, config.activeModel()?.ref)?.label;
  const usage = pane === "chat" ? [own && total, filled].filter(Boolean).join(" · ") : "";
  const moreItems: BasedMenuItem[] = [
    ...(inTalk ? [
      ...(onDock ? [{ label: "Hide main agent", onSelect: () => { showAgentNode.set(false); onClose?.(); } }] : []),
      { label: "Other chats", onSelect: () => setPane("history") },
      { label: "New chat", onSelect: startNew },
    ] : []),
    ...(!cli && !talk && pane === "chat" ? [
      { label: "Compare models…", disabled: s.loading || s.running, onSelect: () => setComparing(true) },
      { label: "Open GitHub link…", onSelect: () => { setGithub((g) => ({ ...g, text: draft })); setGithubOpen((n) => n + 1); } },
      ...(canHandOver ? [{ label: "Hand over a password or key…", description: "Agents can use it, the AI never sees it", onSelect: () => setHanding({}) }] : []),
    ] : []),
    ...(inTalk || (!cli && !talk && pane === "chat") ? [{}] : []),
    ...(usage ? [{ label: "Usage", description: usage, disabled: true }] : []),
    { label: "Chat settings…", onSelect: chatSettings },
  ];
  const saveSkill = async (d: SkillDraft) => {
    await brain!.client.saveSkill(d.name, d.description, d.body);
    toast.show(`Saved skill “${d.name}”. Type /${skillCommands([{ id: "", name: d.name, description: "" }])[0]?.name ?? d.name} to use it.`);
  };
  const extras = client.getState().status.state !== "readonly" ? <><ConnectedDevices /><PrivateActions client={client} /></> : null;
  const manageSchedule = (id?: string) => {
    planner.close();
    onClose?.();
    const target = { name: "team", tab: "routines", ...(id ? { item: id } : {}) } as const;
    if (history) history.navigate(target);
    else window.location.hash = routeToHash(target);
  };
  const useLocal = localModel ? () => config.setModel(localModel.ref) : undefined;
  // Die Zeile über den Chats sagt, ob er gerade arbeitet oder fragt.
  const talkRun = agents?.runs.find((r) => isConversationTurn(r.data) && !isRunFinished(r.data.status));
  const talkRow = agents ? <BasedNavRow label="Main agent" testID="chat-main-agent" current={talk && !showSettings} icon={<Icon name="mainAgent" />} onClick={openTalk}
    {...(talkRun ? { end: <StatusCircle state={talkRun.data.status === "needsYou" ? "needs" : "running"} size={16} /> } : {})} /> : null;
  const talkInput = `${inputID}-main`;
  const goTo = (r: Route) => { if (history) history.navigate(r); else window.location.hash = routeToHash(r); };
  const contextInHeader = inTalk && !showSettings && !!onDock && history?.route.name === "home";
  const talkView = <AnswerHooksContext.Provider value={PLAIN_ANSWER}><MainConversation client={client} focusRun={focusRun} reminderID={reminderID} active={active} chats={chats} compact={compact} inputID={talkInput} autoFocus={!untouched.current && !globalThis.document?.documentElement.hasAttribute("data-phone")}
    context={context} contextInHeader={contextInHeader} onNavigate={goTo} onSetup={chatSettings} onFilled={setTalkFilled} /></AnswerHooksContext.Provider>;
  const projects = agents?.projects.filter(p => p.data.status === "active" || p.id === projectID);
  const choices = <>
    {talkRow}
    <ChatHistoryList client={client} chats={chats} list={list} active={s.active} current={cli || talk || projectID ? undefined : s.chatID}
      onOpen={openHit} onDelete={writable ? deleteChat : undefined} actions={rowActions} {...(onImport ? { onImport } : {})}
      extra={<>
        {!!projects?.length && <AreaSection label="Projects">{projects.map(p =>
          <BasedNavRow key={p.id} label={p.name} current={p.id === projectID} icon={<Icon name="folder" />} onClick={() => chooseProject(p.id)} />
        )}</AreaSection>}
        {!projectID && cliList(() => setPane("chat"))}
      </>} />
  </>;
  const navigation = mode === "page" && !showSettings && !historyToggle
    ? sideShown
      ? <AreaSidebar label="Chats"><div className="chat-side chat-side-area" data-testid="chat-side">{choices}</div></AreaSidebar>
      : <aside className="chat-side" aria-label="Chats" data-testid="chat-side">{choices}</aside>
    : null;
  const switcher = historyToggle && !showSettings && !inTalk ? <BasedIconButton variant="ghost"
    label={showHistory ? "Back to chat" : "Chats"} icon={<Icon name={showHistory ? "back" : "history"} size={18} />}
    onClick={() => setPane(showHistory ? "chat" : "history")} /> : null;
  const size = onToggleMode && !showSettings && !phone ? <BasedIconButton variant="ghost" testID="chat-size"
    label={mode === "panel" ? "Open full size" : "Open as side panel"} tooltip={`${mode === "panel" ? "Open full size" : "Open as side panel"} (${keyLabel("j", true)})`}
    icon={<Icon name={mode === "panel" ? "expand" : "sidebar"} size={18} />} onClick={onToggleMode} /> : null;
  const close = onClose ? <BasedIconButton variant="ghost" label="Close chat" icon={<Icon name="close" size={18} />} onClick={onClose} /> : null;
  if (projectID && history) return <ProjectChat key={projectID} client={client} history={history} projectID={projectID}
    mode={mode} onChoose={chooseProject} navigation={navigation}
    headerActions={<>{switcher}{size}{close}</>}
    hiddenHistory={showHistory && !native ? <div className="chat-scroll">{choices}</div> : null} />;
  // Das Gespräch mit dem Hauptagenten zeichnet in der iPhone-App das Web, wie den Chat eines laufenden Projekts; iOS hat den Kopf.
  if (native && talk && !showHistory) return (
    <ArtifactWorkspace history={history} markdown={text => <AnswerMarkdown text={text} streaming={false} />} client={client} scope={MAIN_CONVERSATION} sources={NO_SOURCES} inputID={talkInput}>
    <section ref={view} className="chat-view chat-page" aria-label="Main agent" data-testid="chat-page" data-compact="">
      <span hidden data-native-title="Main agent" />
      <header className="chat-head" data-app=""><span data-native-back=""><BasedButton label="Back to chats" onClick={() => setPane("history")} /></span><AreaActions><ArtifactMenu /></AreaActions></header>
      <div className="chat-body"><div className="chat-main">{talkView}</div><ArtifactDock /></div>
    </section>
    </ArtifactWorkspace>
  );
  if (native && !reviewing) return (
    <BrainChatContext.Provider value={brain}>
    <ArtifactWorkspace history={history} markdown={text => <AnswerMarkdown text={text} streaming={false} />} client={client} scope={s.chatID ?? ""} sources={showHistory || cli || s.loading ? [] : sources} inputID={s.editing === undefined ? inputID : undefined}>
    <section ref={view} className="chat-view chat-page" aria-label="Chat with Based" data-testid="chat-page">
      {showHistory ? <NativeChats client={client} chats={chats} list={list} active={s.active} current={s.chatID} actions={rowActions} onTalk={openTalk} onOpen={(id, message) => { setFromList(true); openHit(id, message); }} onRename={(name, id) => controller.rename(name, id)} onDelete={deleteChat}
        onNew={() => { setFromList(true); startNew(); }} onImport={onImport && (() => report(onImport().then((n) => toast.show(n === 0 ? "No old chats found." : `Imported ${n} chat${n === 1 ? "" : "s"}.`))))} onCli={(session, connection) => { setCli({ session, connection }); setPane("chat"); }} />
        : cli ? <NativeCliChat session={cli.session} connection={cli.connection} onBack={() => { setCli(undefined); setPane("history"); }} />
        : <NativeConversation key={draftKey} client={client} controller={controller} config={config} s={s} items={t.items} title={title} draftKey={draftKey} inputID={inputID} brain={brain} brainEvents={brainEvents} actions={messageActions} resumable={resumable} writable={writable} model={modelState} settled={ai.loaded}
          onPictures={reading && pictures ? reviewPictures : undefined}
          commands={slash.items} onCommand={pickCommand} permissions={PERMISSIONS} permission={permissionName} onPermission={pickPermission} projects={agents?.projects.filter((x) => x.data.status === "active") ?? []} elsewhere={elsewhere} useLocal={useLocal} loadError={!!loadError} models={models.length}
          more={[...(info ? [{ label: "Rename…", onSelect: () => setRenaming({ id: info.id, title, at: "title" }) }, { label: info.pinned ? "Unpin" : "Pin to top", onSelect: () => rowActions.pin?.(info) }, { label: "Copy link", onSelect: () => rowActions.copyLink?.(info) }, { label: "Export as Markdown", onSelect: () => rowActions.exportChat?.({ ...info, title }) }, {}] : []), ...moreItems, ...(info ? [{}, { label: "Delete chat", danger: true, onSelect: () => { deleteChat(info.id); if (fromList) setPane("history"); } }] : [])]}
          submit={submitNative} again={submitRequest} onDraft={onDraft} onRetry={() => report(controller.retry())} onOpen={openHit} onSettings={openModelSettings} onSchedule={schedule} onCancelEdit={cancelEdit} onNew={nothingNew ? undefined : startNew} onChats={() => { setFromList(true); setPane("history"); }} fromList={fromList}
          onProject={(projectID) => history?.navigate({ name: "chat", projectID })} jump={jump?.message && jump.id === s.chatID && !s.loading ? jump.message : undefined} onJumped={() => setJump(undefined)} onGithub={(text) => setGithub((g) => ({ text, n: g.n + 1 }))} extras={extras} pasted={pastedNote ? { text: pastedNote, onSend: sendAnyway, onStore: storePasted } : undefined} secretAsks={canHandOver ? secrets.asks : []} onSecret={(ask) => setHanding({ ask })} onNoSecret={(ask) => report(secretsClient().decline(ask.id))} />}
      {scheduling && !agents && !loadError ? <NativeScheduleWait close={planner.close} /> : null}
      {scheduling && agents ? <NativeSchedule client={client} writable={writable} snap={agents} initial={scheduled.text} close={planner.close} manage={manageSchedule} /> : null}
      {renaming?.at === "title" ? <NativeChatName title={renaming.title} onSave={saveName} onClose={endRename} /> : null}
      {skillDraft && skillIn === s.chatID ? <NativeSkill draft={skillDraft} onSave={saveSkill} onClose={() => setSkillDraft(undefined)} /> : null}
      {comparing && <CompareDialog controller={controller} config={config} close={() => setComparing(false)} settings={() => { setComparing(false); chatSettings(); }} />}
      {handing ? <SecretForm dialog ask={handing.ask} value={handing.value} onClose={closeHanding} onSaved={handed} /> : null}
      <GithubReview text={github.text} request={github.n + githubOpen} />
      {planner.confirm}
      {toast.node}
    </section>
    </ArtifactWorkspace>
    </BrainChatContext.Provider>
  );
  return (
    <BrainChatContext.Provider value={brain}>
    <AnswerHooksContext.Provider value={answerHooks}>
    <ArtifactWorkspace history={history} markdown={text => <AnswerMarkdown text={text} streaming={false} />} client={client} scope={talk ? MAIN_CONVERSATION : s.chatID ?? ""} sources={showHistory || showSettings || cli || talk || s.loading ? NO_SOURCES : sources}
      inputID={talk ? talkInput : s.editing === undefined ? inputID : undefined}>
    <section ref={view} onFocusCapture={touch} onPointerDownCapture={touch} className={`chat-view chat-${mode}`} data-compact={compact || undefined} aria-label="Chat with Based" data-testid={mode === "panel" ? "chat-panel" : "chat-page"}>
      {reviewing ? <header className="chat-head" data-app="" data-native-title={title}>
        <span data-native-back=""><BasedButton label="Back to chat" onClick={closePictures} /></span>
      </header> : <header className="chat-head">
        {mode === "page" && history && !document.documentElement.hasAttribute("data-phone") ? <span className="chat-history-buttons"><HistoryButtons history={history} /></span> : null}
        {renaming?.at === "title" && !talk && !showSettings && !showHistory ? <BasedInlineName label="Chat name" value={renaming.title || title} testID="chat-rename" onSave={saveName} onClose={endRename} />
          : <span className="chat-title t-section" title={title}>{showSettings ? "Chat settings" : showHistory ? "Chats" : title}</span>}
        {contextInHeader && context}
        <span className="chat-head-actions">
          <ArtifactMenu />
          {pane === "chat" && !talk && <GithubReview text={draft} request={githubOpen} />}
          {switcher}
          {/* Dieselbe Ordnung wie in jedem Bereich (docs/design/elements.md): anlegen, dann „More“. */}
          {/* BSD-300: Im leeren neuen Chat gibt es nichts neu anzufangen, dort fehlt der Knopf. */}
          {showSettings ? <BasedButton label="Back to chat" variant="ghost" icon={<Icon name="back" size={16} />} onClick={() => setPane("chat")} />
            : inTalk || nothingNew ? null : compact ? <BasedIconButton label="New chat" tooltip="New chat" icon={<Icon name="plus" size={18} />} onClick={startNew} />
            : <BasedButton label="New chat" icon={<Icon name="plus" size={16} />} onClick={startNew} />}
          {showSettings ? null : <BasedMenu label="More" icon={<Icon name="more" size={18} />} variant="ghost" align="end" items={moreItems} />}
          {inTalk && onDock && <BasedIconButton variant="ghost" label="Open as side panel" icon={<Icon name="sidebar" size={18} />} onClick={onDock} />}
          {size}{close}
        </span>
      </header>}
      {scheduling && !agents && !loadError && <BasedInlineStatus message="Loading routines…"
        action={<BasedButton variant="ghost" label="Cancel" onClick={planner.close} />} />}
      {scheduled !== undefined && agents && <div className={scheduling && writable ? "chat-fill" : undefined} hidden={!scheduling || !writable}><ChatSchedule key={scheduled.n} held={planner.held} client={client} snap={agents} initial={scheduled.text}
        close={planner.close} manage={manageSchedule} /></div>}
      {comparing && <CompareDialog controller={controller} config={config} close={() => setComparing(false)} settings={() => { setComparing(false); chatSettings(); }} />}
      <div className="chat-body">
        {navigation}
        <div className="chat-main">
          {showSettings ? (
            <div className="chat-scroll" tabIndex={-1} role="region" aria-label="Chat settings"><AiSettingsSection config={config} compact={compact} {...(setupKind ? { initialKind: setupKind } : serverMissing && preferred ? { initialKind: preferred } : {})} /></div>
          ) : showHistory ? (
            <div className="chat-scroll">{choices}</div>
          ) : cli ? (
            <CliChatView session={cli.session} connection={cli.connection} />
          ) : talk ? talkView : (
            <>
              <div ref={messages} className="chat-scroll" data-testid="chat-messages">
                {s.error && !(serverMissing && s.error === modelState.fix && !showSettings) ? <p className="chat-error t-desc" role="alert">{s.error}</p> : null}
                {s.loading ? <p className="t-meta" role="status">Loading…</p> : (
                  <ChatMessages key={s.chatID ?? ""} chat={s.chatID} client={client} onGrow={settle} title={titleOf} items={t.items} running={s.running} reconnecting={!!s.reconnecting} resumable={resumable} approvals={s.approvals} onAnswer={(key, ok) => controller.answer(key, ok)} onRetry={() => report(controller.retry())} empty={empty} undo={{ results: s.undone, session: s.undoSession, run: (token) => void controller.undoTool(token) }}
                    actions={messageActions} />
                )}
              </div>
              {away && reading && <aside className="chat-latest">
                {s.approvals.length ? <BasedButton label="Review request" icon={<Icon name="down" size={16} />} onClick={latest} />
                  : <BasedIconButton label="Jump to latest" icon={<Icon name="down" size={16} />} onClick={latest} />}
              </aside>}
              {elsewhere ? <div className="chat-elsewhere"><BasedInlineStatus testID="chat-elsewhere" message={`“${elsewhere.title || "Another chat"}” needs your approval.`}
                action={<BasedButton variant="ghost" label="Open chat" onClick={() => openHit(elsewhere.id)} />} /></div> : null}
              {s.waiting.length > 0 ? (
                <ul className="chat-queue" aria-label="Waiting messages" data-testid="chat-queue">
                  {s.waiting.map((w) => {
                    const caption = attachedDocuments(w.text)?.caption ?? w.text;
                    return (
                      <li key={w.id} className="chat-queued">
                        <span className="chat-queued-text" title={caption}>{caption}</span>
                        <Button variant="ghost" label="Send now" onClick={() => controller.sendNow(w.id)} />
                        <IconButton variant="ghost" label="Remove waiting message" icon={<Icon name="close" size={14} />} onClick={() => controller.removeQueued(w.id)} />
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {s.plan && s.plan.chatID === s.chatID && !s.running ? (
                // BSD-245: Plan-Modus – gesammelte Schritte erst nach „Run plan“ ausführen.
                <Banner
                  status="info"
                  data-testid="chat-plan"
                  title={`Plan ready: ${s.plan.steps.length} ${s.plan.steps.length === 1 ? "change" : "changes"}`}
                  description={s.plan.steps.map((x, i) => `${i + 1}. ${x.name.replace(/_/g, " ")}`).join(" · ")}
                  endContent={
                    <HStack gap={2}>
                      <Button variant="primary" label="Run plan" onClick={() => void controller.runPlan()} />
                      <Button variant="ghost" label="Dismiss" onClick={() => controller.dismissPlan()} />
                    </HStack>
                  }
                />
              ) : null}
              {loadError}
              {brain ? <BrainComposerBar brain={brain} onDecided={() => setSubmitRequest((n) => n + 1)} onUseLocal={useLocal} /> : null}
              {pastedNote && !handing ? <div className="chat-elsewhere" role="alert"><BasedInlineStatus testID="chat-pasted" message={pastedNote} action={<span className="chat-pasted-actions">
                <BasedButton variant="ghost" label="Send anyway" onClick={sendAnyway} />
                {storePasted ? <BasedButton label="Store safely…" onClick={storePasted} /> : null}</span>} /></div> : null}
              {handing ? <div className="chat-handing"><SecretForm value={handing.value} onClose={closeHanding} onSaved={handed} /></div> : null}
              {s.compacting ? <BasedInlineStatus message="Summarizing earlier messages…" action={<BasedButton variant="ghost" label="Stop" onClick={() => controller.stopCompacting()} />} /> : null}
            </>
          )}
          {!cli && !talk && (
            <>
              {s.editing !== undefined ? <EditingBar onCancel={cancelEdit} /> : null}
              <GithubReview text={draft} />
              <div className="chat-composer" onKeyDownCapture={(e) => {
                // Slash-Menü und ↑ (letzte Nachricht bearbeiten) – der Fokus bleibt im Feld.
                if (composing(e) || e.metaKey || e.ctrlKey || e.altKey || !(e.target instanceof HTMLTextAreaElement)) return;
                const stop = () => { e.preventDefault(); e.stopPropagation(); };
                if (slash.items.length > 0) {
                  if (e.key === "ArrowDown") { stop(); slash.move(1); return; }
                  if (e.key === "ArrowUp") { stop(); slash.move(-1); return; }
                  if (e.key === "Escape") { stop(); slash.dismiss(); return; }
                  const pick = slash.items[slash.active];
                  // Schon ausgeschrieben, oder es geht zurück: Tab verlässt das Feld wie überall.
                  if (e.key === "Tab" && (e.shiftKey || (pick && !pick.skill && draft === `/${pick.name}`))) { slash.dismiss(); return; }
                  if (pick && ((e.key === "Tab" && !e.shiftKey) || (e.key === "Enter" && !e.shiftKey && (pick.skill || draft.trim() !== `/${pick.name}`)))) {
                    stop();
                    pickCommand(pick);
                    return;
                  }
                }
                if (pane === "chat" && e.key === "ArrowUp" && draft === "" && lastUser > 0 && !s.running) { stop(); startEdit(lastUser); return; }
                if (e.key === "Escape" && s.editing !== undefined) { stop(); cancelEdit(); }
              }}>
                {/* Keep model setup immediately before the draft for Shift+Tab. */}
                {!showSettings && <div className="chat-contexts">{context}{phone && scope}
                  {extras}
                  {!s.loading && <ContextRing events={s.events} selected={config.activeModel()?.ref} />}
                </div>}
                {showSettings ? null : needsSetup ? <div className="chat-setup" data-testid="chat-setup">
                  <QuickModelSetup onChoose={kind => { setSetupKind(kind); setPane("settings"); }} />
                </div> : <ModelState context="chat" inField ready={s.ready} config={config} onSetup={openModelSettings} />}
                {config.needsApproval() && <BasedInlineStatus message="The server default uses a separately billed API."
                  action={<BasedButton variant="ghost" label="Review model" onClick={openModelPicker} />} />}
                <Composer client={client} key={draftKey} draftKey={draftKey}
                  pictures={pictures} pictureRecipient={chatPictureRecipient(config.activeModel())} onDraftChange={onDraft}
                  showDetails={false}
                  tools={writable && !showSettings ? <BasedIconButton label="Schedule" icon={<Icon name="calendar" size={16} />} onClick={() => schedule(draft)} /> : null}
                  inputID={inputID}
                  autoFocus={!untouched.current && !globalThis.document?.documentElement.hasAttribute("data-phone")}
                  placeholder={!s.ready ? "Draft a message…" : s.running ? "Queue a message" : s.editing !== undefined ? "Edit your message" : "Ask Based · / for commands"}
                  submitRequest={submitRequest}
                  onSubmit={submit}
                  busy={s.running}
                  onStop={() => controller.stop()}
                  disabled={s.loading}
                  sendDisabled={(!s.ready || config.needsApproval()) && !worksWithoutModel(draft)}
                  list={<SlashMenu items={slash.items} active={slash.active} onPick={pickCommand} />}
                  modelPicker={<>{!phone && scope}{modelMissing ? (showSettings ? null : <ModelSetupButton onSetup={openModelSettings} />) : <ModelPicker config={config} testID="chat-model" brief short={compact ? "thinking" : undefined}
                    fallback={s.ready ? "Scripted" : modelState.checking ? "Checking…" : offline ? "Server offline" : "No model"}
                    setup={{ label: offline ? "Sync & server…" : models.length ? "Manage models…" : serverMissing ? "Check sign-in…" : "Set up a model…", open: (kind) => { if (kind && !offline) setSetupKind(kind); openModelSettings(); } }} />}</>}
                  permission={<BasedPicker label="Permission" brief testID="chat-permission" options={permissionOptions} defaultValue={DEFAULT_PERMISSION} value={ai.settings.permission ?? DEFAULT_PERMISSION}
                    onChange={(mode) => config.setPermission(mode as PermissionMode)} />}
                />
              </div>
            </>
          )}
        </div>
        <ArtifactDock />
      </div>
      <SaveSkillDialog draft={skillIn === s.chatID ? skillDraft : undefined} onClose={() => setSkillDraft(undefined)} onSave={saveSkill} />
      {planner.confirm}
      {toast.node}
    </section>
    </ArtifactWorkspace>
    </AnswerHooksContext.Provider>
    </BrainChatContext.Provider>
  );
}
