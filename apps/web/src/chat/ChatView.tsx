// BSD-159: der Chat – im rechten Panel (⌘J) und als Vollseite. Kopf mit Verlauf, neuem Chat, Einstellungen und
// Größe; darunter Verlauf, Einstellungen oder Gespräch; unten Warteschlange und Composer (Agent · Compute ·
// Permission). Zustand: ChatController (eins für Panel und Vollseite).
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Layout";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import type { ChatInfo, CliSession, ComputeLevel, PermissionMode } from "@based/brain";
import { BasedChip } from "@based/ui/astryx";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { CliChatList, CliChatView, cliKey } from "../coding/CliChats.js";
import type { CodingConnection } from "../coding/connection.js";
import { Composer, type ComposerOption } from "../components/Composer.js";
import { BasedEmpty } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { relative } from "../shell/format.js";
import { AiSettingsSection, PERMISSIONS } from "./AiSettingsSection.js";
import { aiConfig, type AiConfig } from "./aiConfig.js";
import { BrainChatContext, BrainComposerBar, brainEventsByTurn, CitationLink, TurnBrainExtras, useCitedText } from "../brain/BrainChatUI.js";
import { brainChatOf } from "../brain/setup.js";
import { AnswerHooksContext, ChatMessages, usageLine, type AnswerHooks } from "./ChatMessages.js";
import { transcriptOf, type ChatController } from "./controller.js";
import { dismissViewContext, restoreViewContext, subscribeViewContext, viewContextState } from "./viewContext.js";
import "./chat.css";

/** Swift-Datum (Sekunden seit 2001) → ms seit 1970. */
const fromSwift = (t: number) => (t + 978_307_200) * 1000;

/**
 * „KI überall“: was der Chat von der offenen Ansicht mitbekommt – als Pille über dem Composer. Gedrückt heißt: geht
 * mit der nächsten Nachricht mit; abwählen gilt, bis etwas anderes offen ist.
 */
function ViewContextBar() {
  const s = useSyncExternalStore(subscribeViewContext, viewContextState);
  if (!s.context) return null;
  return (
    <div className="chat-context" role="group" aria-label="What Based sees" data-testid="chat-context">
      <span className="t-meta">Looking at</span>
      <BasedChip
        label={s.context.label} pressed={!s.dismissed} testID="chat-context-chip"
        tooltip={s.dismissed ? "Not sent with your message. Press to include it again." : "Based knows what you have open. Press to leave it out."}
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

export function ChatHistoryList({ chats, current, onOpen, onDelete, onImport, extra }: { chats: readonly ChatInfo[]; current: string | undefined; onOpen: (id: string) => void; onDelete: (id: string) => void; onImport?: () => Promise<number>; /** Weitere Gruppen unter den Chats (BSD-251: Gespräche aus Claude Code und Codex). */ extra?: React.ReactNode }) {
  const importer = <>{extra}{onImport ? <ImportOldChats onImport={onImport} /> : null}</>;
  if (chats.length === 0) return <><p className="t-desc chat-history-empty">No chats yet.</p>{importer}</>;
  return (
    <>
    <List density="compact" header={<span className="t-meta">Chats</span>}>
      {chats.map((c) => (
        <ListItem
          key={c.id}
          label={c.title || "New chat"}
          description={[relative(new Date(fromSwift(c.updatedAt))), usageLine(c.usage)].filter(Boolean).join(" · ")}
          isSelected={c.id === current}
          onClick={() => onOpen(c.id)}
          endContent={<IconButton variant="ghost" label={`Delete ${c.title || "chat"}`} icon={<Icon name="trash" size={16} />} onClick={(e) => { e.stopPropagation(); onDelete(c.id); }} />}
        />
      ))}
    </List>
    {importer}
    </>
  );
}

export interface ChatViewProps {
  controller: ChatController;
  /** Alte Transkripte übernehmen; gibt die Zahl neuer Chats zurück. */
  onImport?: () => Promise<number>;
  chats: readonly ChatInfo[];
  mode: "panel" | "page";
  onClose?: () => void;
  onToggleMode?: () => void;
  config?: AiConfig;
}

export function ChatView({ controller, chats, mode, onClose, onToggleMode, onImport, config = aiConfig() }: ChatViewProps) {
  const s = useSyncExternalStore(controller.subscribe, controller.getState);
  const ai = useSyncExternalStore(config.subscribe, config.getState);
  const [pane, setPane] = useState<ChatPane>("chat");
  // BSD-251: ein Gespräch aus Claude Code/Codex, das gerade statt eines Based-Chats gezeigt wird (nur lesen).
  const [cli, setCli] = useState<{ session: CliSession; connection: CodingConnection }>();
  const t = useMemo(() => transcriptOf(s.events), [s.events]);
  const info = chats.find((c) => c.id === s.chatID);
  const title = cli ? cli.session.title || "Untitled" : info?.title || (t.items[0]?.kind === "user" ? t.items[0].text : "") || "New chat";
  const cliList = (after?: () => void) => <CliChatList current={cli ? cliKey(cli.session) : undefined} onOpen={(session, connection) => { setCli({ session, connection }); after?.(); }} />;
  const total = usageLine(t.usage);
  const brain = brainChatOf(controller);
  const brainEvents = useMemo(() => brainEventsByTurn(s.events), [s.events]);
  const answerHooks = useMemo<AnswerHooks>(() => (brain ? {
    useText: useCitedText,
    Link: CitationLink,
    turnExtras: (n) => {
      const ev = brainEvents.get(n);
      return ev ? <TurnBrainExtras events={ev} brain={brain} /> : null;
    },
  } : { useText: (x: string) => x }), [brain, brainEvents]);

  useEffect(() => {
    if (!ai.loaded) void config.load();
  }, [ai.loaded, config]);

  const models = config.models().filter((m) => m.usable);
  const active = config.activeModel();
  const localModel = models.find((m) => m.kind === "ollama");
  const [submitRequest, setSubmitRequest] = useState(0);
  const computeLevel = config.getState().settings.compute;
  const computeLevelName = computeLevel ? ({ auto: "Auto", low: "Fast", high: "Deep" } as const)[computeLevel] : undefined;
  // BSD-242: Low/Auto/High vor den einzelnen Modellen (die Wahl eines Modells schaltet das Routing aus).
  const LEVELS: { name: string; level: ComputeLevel; desc: string; icon: ComposerOption["icon"] }[] = [
    { name: "Auto", level: "auto", desc: "Picks a model per task", icon: "auto" },
    { name: "Fast", level: "low", desc: "Smallest model, quick answers", icon: "fast" },
    { name: "Deep", level: "high", desc: "Strongest model, long reasoning", icon: "deep" },
  ];
  const levelOptions: ComposerOption[] = models.length > 1 ? LEVELS.map((l) => ({ name: l.name, desc: l.desc, icon: l.icon })) : [];
  const computeOptions: ComposerOption[] = [...levelOptions, ...models.map((m) => ({ name: m.ref, desc: m.kind === "ollama" ? "On this computer" : m.kind === "chatgpt" ? "Your ChatGPT plan via Codex" : m.kind === "claude" ? "Your Claude plan via Claude Code" : "Your API key", icon: (m.kind === "ollama" ? "fast" : "model") as ComposerOption["icon"] }))];
  const permissionOptions: ComposerOption[] = PERMISSIONS.map((p) => ({ name: p.name, desc: p.desc, icon: p.mode === "free" ? "free" : p.mode === "ask" || p.mode === "plan" ? "ask" : "perm" }));
  const permissionName = PERMISSIONS.find((p) => p.mode === ai.settings.permission)?.name ?? "Ask before edits";

  const empty = s.ready ? (
    <BasedEmpty icon={<Icon name="chat" />} title="Ask Based" description="Ask about your notes, or tell Based what to write. It can search, read and change pages and databases." />
  ) : (
    <BasedEmpty
      icon={<Icon name="chat" />}
      title="No model set up"
      description="Add an API key or a local model to start chatting. Nothing is sent anywhere until you do."
      action={{ label: "Set up a model", variant: "primary", onClick: () => setPane("settings") }}
    />
  );

  const showSettings = pane === "settings";
  return (
    <BrainChatContext.Provider value={brain}>
    <AnswerHooksContext.Provider value={answerHooks}>
    <section className={`chat-view chat-${mode}`} aria-label="Chat with Based" data-testid={mode === "panel" ? "chat-panel" : "chat-page"}>
      <header className="chat-head">
        <span className="chat-title t-section" title={title}>{showSettings ? "Chat settings" : pane === "history" && mode === "panel" ? "Chats" : title}</span>
        <span className="chat-head-actions">
          {mode === "panel" ? (
            <IconButton variant="ghost" label="Chats" icon={<Icon name="history" size={18} />} onClick={() => setPane(pane === "history" ? "chat" : "history")} />
          ) : null}
          {/* BSD-300: Im leeren neuen Chat gibt es nichts neu anzufangen – Knopf aus statt ohne Wirkung. */}
          <IconButton variant="ghost" label="New chat" icon={<Icon name="plus" size={18} />} isDisabled={!cli && pane === "chat" && t.items.length === 0 && !s.chatID} onClick={() => { controller.newChat(); setCli(undefined); setPane("chat"); }} />
          <IconButton variant="ghost" label="Chat settings" icon={<Icon name="settings" size={18} />} onClick={() => setPane(showSettings ? "chat" : "settings")} />
          {onToggleMode ? (
            <IconButton variant="ghost" label={mode === "panel" ? "Open as page" : "Open as side panel"} icon={<Icon name={mode === "panel" ? "expand" : "collapse"} size={18} />} onClick={onToggleMode} />
          ) : null}
          {onClose ? <IconButton variant="ghost" label="Close chat" icon={<Icon name="close" size={18} />} onClick={onClose} /> : null}
        </span>
      </header>
      <div className="chat-body">
        {mode === "page" && !showSettings ? (
          <aside className="chat-side" aria-label="Chats">
            <ChatHistoryList chats={chats} current={cli ? undefined : s.chatID} onOpen={(id) => { setCli(undefined); void controller.open(id); }} onDelete={(id) => void controller.remove(id)} extra={cliList()} {...(onImport ? { onImport } : {})} />
          </aside>
        ) : null}
        <div className="chat-main">
          {showSettings ? (
            <div className="chat-scroll"><AiSettingsSection config={config} compact={mode === "panel"} /></div>
          ) : pane === "history" && mode === "panel" ? (
            <div className="chat-scroll">
              <ChatHistoryList chats={chats} current={cli ? undefined : s.chatID} onOpen={(id) => { setCli(undefined); void controller.open(id); setPane("chat"); }} onDelete={(id) => void controller.remove(id)} extra={cliList(() => setPane("chat"))} {...(onImport ? { onImport } : {})} />
            </div>
          ) : cli ? (
            <CliChatView session={cli.session} connection={cli.connection} />
          ) : (
            <>
              <div className="chat-scroll" data-testid="chat-messages">
                {s.error ? <p className="chat-error t-desc" role="alert">{s.error}</p> : null}
                {s.loading ? <p className="t-meta" role="status">Loading…</p> : (
                  <ChatMessages items={t.items} running={s.running} approvals={s.approvals} onAnswer={(id, ok) => controller.answer(id, ok)} onRetry={() => controller.retry()} empty={empty} undo={{ results: s.undone, session: s.undoSession, run: (id, token) => void controller.undoTool(id, token) }} />
                )}
              </div>
              {s.waiting.length > 0 ? (
                <ul className="chat-queue" aria-label="Waiting messages" data-testid="chat-queue">
                  {s.waiting.map((w) => (
                    <li key={w.id} className="chat-queued">
                      <span className="t-meta">Waiting</span>
                      <span className="chat-queued-text">{w.text}</span>
                      <Button variant="ghost" label="Send now" onClick={() => controller.sendNow(w.id)} />
                      <IconButton variant="ghost" label="Remove waiting message" icon={<Icon name="close" size={14} />} onClick={() => controller.removeQueued(w.id)} />
                    </li>
                  ))}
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
              {mode === "panel" ? <ViewContextBar /> : null}
              {brain ? <BrainComposerBar brain={brain} onDecided={() => setSubmitRequest((n) => n + 1)} onUseLocal={localModel ? () => config.setModel(localModel.ref) : undefined} /> : null}
              <div className="chat-composer">
                <Composer
                  onDraftChange={brain ? (text) => brain.setDraft(text) : undefined}
                  showDetails={mode === "page" || !!total}
                  inputID={`chat-input-${mode}`}
                  autoFocus
                  placeholder={s.running ? "Queue a message for when Based is done" : "Ask your notes, or tell Based what to do"}
                  submitRequest={submitRequest}
                  onSubmit={(text) => {
                    // BSD-184: Privacy-Check (opt-in) – mit Treffern erst wählen lassen.
                    if (brain && !brain.gate(text, controller.reach())) return false;
                    brain?.captureSend(text);
                    void controller.send(text);
                  }}
                  busy={s.running}
                  onStop={() => controller.stop()}
                  disabled={!s.ready}
                  hide={["agent"]}
                  options={{ compute: computeOptions.length > 0 ? computeOptions : [{ name: "Set up a model…", desc: "Add a key or a local model", icon: "pick" }], permission: permissionOptions }}
                  foot={{ compute: "Models come from your providers in chat settings.", permission: "Every change by Based is one undo step." }}
                  picked={{ compute: computeLevelName ? `${computeLevelName}${s.lastRoute?.model ? ` · ${s.lastRoute.model}` : ""}` : active?.ref ?? (s.ready ? "Scripted" : "No model"), permission: permissionName }}
                  onPick={(key, name) => {
                    if (key === "compute") {
                      const lvl = LEVELS.find((l) => l.name === name);
                      if (lvl) config.setCompute(lvl.level);
                      else if (models.some((m) => m.ref === name)) config.setModel(name);
                      else setPane("settings");
                    } else if (key === "permission") {
                      const p = PERMISSIONS.find((x) => x.name === name);
                      if (p) config.setPermission(p.mode as PermissionMode);
                    }
                  }}
                  details={total ? <span data-testid={mode === "panel" ? "chat-usage" : undefined} title="Tokens and estimated cost of this chat">{total}</span> : ""}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </section>
    </AnswerHooksContext.Provider>
    </BrainChatContext.Provider>
  );
}
