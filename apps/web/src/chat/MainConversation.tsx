// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das eine Gespräch mit dem Hauptagenten (28.12.2026, packages/brain/src/agents/conversation.ts): auf jedem Gerät
// dasselbe, am Server beantwortet, wenn einer verbunden ist. Hier steht nur die Ansicht; jede Nachricht ist ein Lauf,
// ihre Mitschrift kommt aus dem Chat dieses Laufs. Aufträge im Hintergrund und die von Home stehen mit darin.
import { isProjectTurn, soundsDecisive, withChat, checkInSettings, agentName, CHECK_IN_ROLE, conversationEntries, deviceTimeZone, isRunFinished, toMs, type AgentSnapshot, type ChatInfo, type ConversationEntry, type ConversationTeam, type Rec, type RunData, type StoredChatEvent } from "@based/brain";
import { pastedSecret, type PastedSecret, type SavedSecret } from "@based/brain/secrets";
import { liveEntries } from "@based/brain/home";
import { dateAndTime } from "../shell/format.js";
import { BasedMenu, BasedButton, BasedIconButton, BasedInlineStatus, BasedLinkRow } from "@based/ui/astryx";
import { circleOf, StatusCircle } from "@based/ui";
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { TurnBrainExtras } from "../brain/BrainChatUI.js";
import { BrainClient } from "../brain/client.js";
import { memoryTitle, parseChatCommand } from "./commands.js";
import { conversationMemory } from "../brain/conversationMemory.js";
import type { MemoryActions } from "../brain/runtime.js";
import { aiConfig } from "./aiConfig.js";
import { useChatInput } from "./chatInput.js";
import { ContextRing } from "./ContextRing.js";
import { contextReading } from "./contextReading.js";
import { RequestComposer, mainDraftKey } from "../components/RequestComposer.js";
import { LocalBrief } from "../messenger/LocalBrief.js";
import { useNow } from "../home/hooks.js";
import { PlannerControls } from "../home/PlannerControls.js";
import { ApprovalDetails } from "../home/ApprovalDetails.js";
import { RunApproval } from "../home/RunApproval.js";
import { projectRunEntry } from "./projectThread.js";
import { selectProjectReply } from "./projectDelivery.js";
import { RunWait } from "../home/RunWait.js";
import { WrittenPages } from "../home/WrittenPages.js";
import { Icon } from "../icons.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { SecretForm, useSecrets } from "../secrets/SecretForm.js";
import { isGuest } from "../shell/guest.js";
import type { Route } from "../shell/router.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { tasksRuntime, type TasksRuntime, type TasksUiState } from "../tasks/runtime.js";
import { reviewRun } from "../team/runReview.js";
import type { StoreClient } from "../worker/client.js";
import { askAbout } from "./askAbout.js";
import { ArtifactText } from "./ArtifactWorkspace.js";
import { useAgentVoice } from "./useAgentVoice.js";
import { targetLabel, targetRoute } from "../inbox/model.js";
import { agentReminder, remindLater } from "./agentReminder.js";
import { cardOrder, unreadTalk } from "./agentNode.js";
import { AnswerHooksContext, AnswerMarkdown, ChatMessages, type AnswerHooks, type MessageActions } from "./ChatMessages.js";
import { fillComposer } from "./ChatTools.js";
import { RequestEntry } from "./RequestEntry.js";
import { useTranscript } from "./transcript.js";
import { useChatScroll } from "./useChatScroll.js";
import { formReply } from "./formReply.js";
import { sendMainTurn } from "./sendMainTurn.js";
import { subscribeViewContext, viewContextPrompt, viewContextState } from "./viewContext.js";

/** So viele Einträge stehen beim Öffnen da; „Show earlier“ holt je so viele dazu. */
const STEP = 20;
/** Was gesagt ist, bleibt stehen: kopieren und vorlesen, nicht neu schreiben. */
const ACTIONS: MessageActions = { busy: false };
const none = () => undefined;

export function MainConversation({ client, focusRun, reminderID, active = true, chats, compact, inputID, autoFocus, context, contextInHeader, onNavigate, onSetup, onFilled }: {
  focusRun?: string | undefined; reminderID?: string | undefined; active?: boolean;
  client: StoreClient; chats: readonly ChatInfo[]; compact: boolean; inputID: string; autoFocus: boolean;
  /** Die offene Ansicht im Panel: steht im Feld und geht mit der Nachricht mit. */
  context?: ReactNode; contextInHeader?: boolean; onNavigate: (r: Route) => void; onSetup: () => void;
  /** The fill level of the context, for “More” in the header (the ring only appears when it gets tight). */
  onFilled?: ((label: string | undefined) => void) | undefined;
}) {
  useChatInput(client, mainDraftKey, inputID);
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const snap = state.agents;
  const loadError = useSnapshot(client, "agents", state.ready && !snap);
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const now = useNow(30_000);
  const [older, setOlder] = useState<readonly ConversationEntry[]>();
  const [limit, setLimit] = useState(STEP);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<string>();
  const writable = state.ready && state.status.state !== "readonly" && !isGuest();
  const entries = useMemo(() => {
    const live = snap ? conversationEntries(snap.runs, snap.tasks) : [];
    if (!older) return cardOrder(live);
    // Der Abgleich liefert nur das Neueste; Älteres bleibt, wie es geladen wurde.
    const known = new Set(live.map((e) => e.id));
    return cardOrder([...older.filter((e) => !known.has(e.id)), ...live]);
  }, [snap, older]);
  const jump = focusRun ? entries.findIndex(entry => entry.id === focusRun) : -1;
  const count = jump < 0 ? limit : Math.max(limit, entries.length - jump);
  const shown = entries.slice(-count);
  const turns = entries.flatMap((e) => (e.kind === "turn" ? [e.run] : []));
  const open = turns.filter((r) => !isRunFinished(r.data.status));
  const answering = open.find((r) => r.data.status !== "queued") ?? open[0];

  // Die eigene neue Nachricht holt den Verlauf ans Ende, geladene ältere nicht.
  const [since] = useState(() => Date.now());
  const mine = useMemo(() => entries.filter((e) => e.at >= since).map((e) => ({ kind: e.kind === "turn" ? "user" : e.kind, id: e.id })), [entries, since]);
  const ready = !!snap;
  const asking = ui.approvals.some((a) => shown.some((e) => e.id === a.runID || (e.kind === "background" && e.team?.parts.some(part => part.id === a.runID))));
  const { messages, away, latest, settle } = useChatScroll("main", ready, false, mine, asking, client);
  useLayoutEffect(() => {
    if (!focusRun || jump < 0) return;
    const frame = requestAnimationFrame(() => {
      const row = messages.current?.querySelector<HTMLElement>('[data-object="run:' + CSS.escape(focusRun) + '"]');
      (row?.querySelector('.talk-approval, [data-testid="run-approval"]') ?? row?.querySelector(".thread-actions") ?? row)?.scrollIntoView({ block: "nearest", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRun, jump >= 0, asking, messages]);
  const steady = useRef(settle);
  steady.current = settle;
  const grow = useCallback(() => steady.current(), []);

  // Beim Laden darüber bleibt stehen, was man gerade liest.
  const before = useRef<number>(undefined);
  const earlier = async () => {
    before.current = messages.current ? messages.current.scrollHeight - messages.current.scrollTop : undefined;
    try {
      if (!older) setOlder(await client.agents<ConversationEntry[]>({ op: "conversation" }));
      setLimit(count + STEP);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  useLayoutEffect(() => {
    if (before.current !== undefined && messages.current) messages.current.scrollTop = messages.current.scrollHeight - before.current;
    before.current = undefined;
  }, [limit]);
  const more = entries.length > count || (!older && turns.length >= STEP);

  const act = (id: string, action: () => Promise<unknown>) => {
    if (pending || !writable) return;
    setPending(id);
    setError(undefined);
    action().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setPending(undefined));
  };
  const projectName = (id: string) => snap?.projects.find((p) => p.id === id)?.name;
  // Wer hier liest, hat gesehen, was der Agent von selbst geschrieben hat: Punkt am Knopf und Eintrag im Eingang sind erledigt.
  const unread = unreadTalk(snap).join(" ");
  useEffect(() => {
    if (unread && writable && !document.hidden) void client.agents({ op: "inboxSeen", ids: unread.split(" ") }).catch(() => undefined);
  }, [client, unread, writable, now]);
  // Einmal anbieten; ein „Not now“ gilt auf allen Geräten, danach steht der Schalter in den Einstellungen.
  const [paused, setPaused] = useState<string>();
  const reminder = reminderID && writable && paused !== reminderID ? agentReminder(client, snap, now, reminderID)?.note : undefined;
  const offer = !reminderID && writable && !!snap && ui.ready && !answering && !snap.checkIn;
  const checkIn = (enabled: boolean) => act("check-in", () => client.agents({ op: "setCheckIn", patch: { enabled }, timeZone: deviceTimeZone() }));

  // Fragen zum Anfang passen zu dem, was offen ist, solange es mitgeht.
  const view = useSyncExternalStore(subscribeViewContext, viewContextState);
  const about = context && !view.dismissed ? view.context?.key : undefined;
  // Ein Schlüssel im Klartext stünde für immer im Gespräch und beim Anbieter: einmal anhalten, dann entscheidet der Mensch (wie im Chat).
  const secrets = useSecrets();
  const [draft, setDraft] = useState("");
  const [again, setAgain] = useState(0);
  const allowed = useRef<string>(undefined);
  const [pasted, setPasted] = useState<{ text: string; found: PastedSecret }>();
  const [storing, setStoring] = useState(false);
  const held = pasted?.text === draft ? pasted : undefined;
  const stored = (saved: SavedSecret) => {
    // Erst wenn er sicher liegt, verschwindet der Schlüssel aus dem Entwurf; an seiner Stelle steht sein Name.
    if (pasted) fillComposer(inputID, pasted.text.replace(pasted.found.value, () => `“${saved.label}”`));
    setPasted(undefined); setStoring(false);
  };
  const [memoryNote, setMemoryNote] = useState<string>();
  const say = async (text: string) => {
    setMemoryNote(undefined);
    setError(undefined);
    const command = parseChatCommand(text);
    if (command?.name === "memories" && !command.arg) {
      onNavigate({ name: "team", tab: "memory" });
      return true;
    }
    if (command?.name === "remember") {
      const fact = command.arg;
      if (!fact) throw new Error("Write what you want to remember after /remember.");
      if (pastedSecret(fact)) throw new Error("Remove credentials before saving a memory.");
      const saved = await new BrainClient(client).saveOwn({ title: memoryTitle(fact), kind: soundsDecisive(fact) ? "Decision" : "Notes", body: withChat(fact, "main") });
      setMemoryNote(saved.duplicate ? "Already remembered." : "Saved for future chats.");
      return true;
    }
    const found = allowed.current === text ? undefined : pastedSecret(text);
    if (found) { setPasted({ text, found }); return false; }
    allowed.current = undefined; setPasted(undefined);
    const seen = context ? viewContextPrompt() : undefined;
    await sendMainTurn(client, text, seen);
    return true;
  };
  const activity = entries.flatMap(e => {
    if (e.kind !== "background") return [];
    const status = e.team?.status ?? e.run.data.status;
    return isRunFinished(status) ? [] : [{ run: e.run, status }];
  });
  const checks = checkInSettings(snap?.checkIn);
  const assistant = snap && !isGuest() ? <BasedMenu variant="ghost" align="end" {...(activity.length ? {} : { icon: <Icon name="more" size={16} /> })}
    label={activity.length ? activity.length + " active" : "Assistant"}
    items={[
      { label: "Check-ins", ...(checks.enabled ? { description: "Every " + checks.everyHours + "h" } : {}),
        onSelect: () => onNavigate({ name: "settings", page: "agent-work" }) },
      ...(writable && !draft.trim() ? [{ label: "Remember something…", onSelect: () => fillComposer(inputID, "/remember ") }] : []),
      { label: "Memory", onSelect: () => onNavigate({ name: "team", tab: "memory" }) },
      { label: "Background work", onSelect: () => onNavigate({ name: "team", tab: "runs" }) },
      ...activity.slice(-4).reverse().map(({ run, status }) => ({ label: run.data.title || run.name, description: WORD[status] ?? status,
        onSelect: () => onNavigate({ name: "agent" as const, id: run.id }) })),
    ]} /> : null;
  const latestRun = turns.at(-1);
  const latestTurn = latestRun?.id;
  // Reuse the transcript already loaded by Turn. Never show a previous turn's usage during a new reply.
  const [reading, setReading] = useState<{ id: string; events: readonly StoredChatEvent[] }>();
  const report = useCallback((id: string, events: readonly StoredChatEvent[]) => setReading({ id, events }), []);
  const config = aiConfig();
  const selected = useSyncExternalStore(config.subscribe, () => config.taskModel(snap?.main.model, snap?.main.account)?.ref ?? snap?.main.model);
  const goOn = useCallback((names: readonly string[]) => { void client.agents({ op: "say", text: `${names.map((n) => `“${n}”`).join(" and ")} ${names.length === 1 ? "is" : "are"} saved. Go on.`, id: crypto.randomUUID() }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); }, [client]);
  const measured = reading && reading.id === latestRun?.id ? reading.events : undefined;
  const filled = measured && contextReading(measured, selected, latestRun?.data.modelRef)?.label;
  useEffect(() => { onFilled?.(filled); return () => onFilled?.(undefined); }, [filled, onFilled]);
  // Am Telefon passt die Modellwahl nicht neben die Knöpfe im Feld, dort steht sie darüber.
  const phone = useIsPhone();
  const voice = useAgentVoice(client, active && writable && !phone, !!context, snap);
  const model = writable && snap ? <>
    <PlannerControls ready={ui.ready} client={client} snap={snap} projectID="" setProject={none} hideProject setup={onSetup} onError={setError} onSaving={setSaving} />
    {measured && <ContextRing events={measured} selected={selected} recorded={latestRun?.data.modelRef} />}
  </> : null;
  const status = !state.ready ? "Connecting…" : !snap ? "Loading…" : undefined;

  return <>
    <div ref={messages} className="chat-scroll" data-testid="chat-messages">
      {loadError ?? (status ? <p className="t-meta" role="status">{status}</p> : null)}
      {snap && more ? <div className="talk-earlier"><BasedButton label="Show earlier" variant="ghost" onClick={() => void earlier()} /></div> : null}
      {snap && !entries.length ? <section className="talk-first">
        <h2 className="t-section">What can I take off your hands?</h2>
        {writable ? askAbout(about).questions.map((q) => <BasedButton key={q} label={q} variant="ghost" onClick={() => void say(q).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))} />) : null}
      </section> : null}
      {snap ? <div className="talk" role="log" aria-label="Conversation with the main agent" data-testid="main-conversation">
        {shown.map((e) => e.kind === "turn"
          ? <Turn key={e.id + ":" + (e.run.data.chatID ?? "")} run={e.run} client={client} snap={snap} approvals={ui.approvals} agents={rt.agents} info={chats.find((c) => c.id === e.run.data.chatID)}
              onReading={e.id === latestTurn ? report : undefined} waits={answering !== undefined && answering.id !== e.id} now={now} writable={writable} onHandedOver={writable && e.id === latestTurn ? goOn : undefined} onGrow={grow} onNavigate={onNavigate} onError={setError} />
          : e.kind === "background" && e.run.data.projectID && isProjectTurn(e.run.data)
          ? <section key={e.id} className="talk-task" data-object={"run:" + e.id} aria-label={"Background task: " + e.run.data.title}>
            <RequestEntry {...{ client, projectName, writable, act, onNavigate }} runner={rt.runner} disabled={!!pending}
              busy={pending === e.id || !!e.team?.parts.some(part => part.id === pending)}
              entry={projectRunEntry(e.run, e.team)} />
            <div className="thread-actions">
              <BasedButton label={projectName(e.run.data.projectID) ?? "Open project"} variant="ghost" onClick={() => onNavigate({ name: "project", id: e.run.data.projectID! })} />
              {writable && (e.team?.status ?? e.run.data.status) === "done" && <BasedButton label="Ask about result" variant="ghost" onClick={() => {
                const projectID = e.run.data.projectID!;
                if (selectProjectReply(client, projectID, e.id)) onNavigate({ name: "chat", projectID });
                else setError("Open the project to check the selected result and your draft.");
              }} />}
            </div>
          </section>
          : e.kind === "background"
          ? <Background key={e.id} writable={writable} follow={writable && !draft.trim() && !answering ? () => {
            const input = document.getElementById(inputID);
            if (input instanceof HTMLTextAreaElement && !input.value.trim()) {
              fillComposer(inputID, "Follow up on the result of run " + e.run.id + ". If the result is missing, ask me for it. Otherwise prepare the next step in the background and report back here. Ask before taking external action.");
            }
          } : undefined} team={e.team} run={e.run} client={client} snap={snap} approvals={ui.approvals} agents={rt.agents} now={now} onNavigate={onNavigate} onError={setError} />
          : <RequestEntry key={e.id} client={client} runner={rt.runner} projectName={projectName} writable={writable} disabled={!!pending} busy={pending === e.id} act={act} onNavigate={onNavigate}
              entry={{ key: e.id, request: e.task, runs: snap.runs.filter((r) => r.data.taskID === e.task.id && r.data.kind !== "chat" && r.data.kind !== "main"), updatedAt: e.task.data.updatedAt, needsYou: e.task.data.state === "question" || e.task.data.state === "proposal" }} />)}
      </div> : null}
      {writable && snap && <LocalBrief now={now} snap={snap} onNavigate={onNavigate} />}
      {reminder && <aside className="talk-offer" data-testid="agent-reminder">
        <p className="t-desc"><strong>{reminder.data.title}</strong>{reminder.data.subject && " · " + reminder.data.subject}</p>
        <span><BasedButton label={targetLabel(reminder.data.target)} variant="secondary" onClick={() => {
          const to = targetRoute(reminder.data.target);
          if (!to) return;
          void client.agents({ op: "inboxSeen", ids: [reminder.id] }).catch(() => undefined);
          onNavigate(to);
        }} />
        <BasedButton label={reminder.data.kind === "event" ? "In 5 minutes" : "In 15 minutes"} variant="ghost" onClick={() => {
          remindLater(client, reminder);
          setPaused(reminder.id);
        }} /></span>
      </aside>}
      {offer ? <aside className="talk-offer" data-testid="check-in-offer">
        <p className="t-desc">Check your mail, calendar and tasks every few hours? It writes here only when something needs you.</p>
        <span><BasedButton label="Turn on" variant="secondary" onClick={() => checkIn(true)} disabled={!!pending} />
          <BasedButton label="Not now" variant="ghost" onClick={() => checkIn(false)} disabled={!!pending} /></span>
      </aside> : null}
    </div>
    {away && ready ? <aside className="chat-latest">
      {asking ? <BasedButton label="Review request" icon={<Icon name="down" size={16} />} onClick={latest} />
        : <BasedIconButton label="Jump to latest" icon={<Icon name="down" size={16} />} onClick={latest} />}
    </aside> : null}
    <div className="chat-composer">
      {voice.status}
      {memoryNote && <BasedInlineStatus message={memoryNote} action={<BasedButton label="Review memories" variant="ghost" onClick={() => onNavigate({ name: "team", tab: "memory" })} />} />}
      {error ? <p className="chat-error t-desc" role="alert">{error}</p> : null}
      {phone && model ? <div className="chat-contexts">{model}</div> : null}
      {held && !storing ? <div className="chat-elsewhere" role="alert"><BasedInlineStatus testID="chat-pasted" message={`This message contains ${held.found.kind === "API key" ? "an API key" : "a private key"}. The AI and the conversation would keep it.`} action={<span className="chat-pasted-actions">
        <BasedButton variant="ghost" label="Send anyway" onClick={() => { allowed.current = held.text; setAgain((n) => n + 1); }} />
        {secrets.available && secrets.manage && writable ? <BasedButton label="Store safely…" onClick={() => setStoring(true)} /> : null}</span>} /></div> : null}
      {storing && pasted ? <div className="chat-handing"><SecretForm value={pasted.found.value} onClose={() => setStoring(false)} onSaved={stored} /></div> : null}
      <RequestComposer projectID="" pictureContext={context ? () => viewContextPrompt() : undefined} snap={snap} client={client} inputID={inputID} draftKey={mainDraftKey} label="Message the main agent" showDetails={false}
        autoFocus={autoFocus} disabled={!writable || saving} busy={!!answering} {...(answering ? { onStop: () => void rt.stopRun(answering.id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))) } : {})}
        placeholder={!state.ready ? "Connecting…" : !writable ? "This workspace is read-only" : answering ? "Queue a message" : compact ? "Message your main agent" : "Ask, or hand over a task"}
        notice={contextInHeader ? null : context} onDraftChange={setDraft} submitRequest={again}
        sendDisabled={voice.capturing} voiceActive={voice.active} tools={<>{assistant}{voice.button}</>} modelPicker={phone ? null : model}
        onSubmit={say} />
    </div>
  </>;
}

type RunProps = {
  writable: boolean; run: Rec<RunData>; client: StoreClient; snap: AgentSnapshot; approvals: TasksUiState["approvals"]; agents: TasksRuntime["agents"]; now: number;
  onNavigate: (r: Route) => void; onError: (message: string | undefined) => void;
};

function Approvals({ run, writable, client, snap, approvals, agents, onNavigate, onError }: Omit<RunProps, "now">) {
  return <>{approvals.filter((a) => a.runID === run.id).map((a) =>
    <div key={a.callID} className="talk-approval">{writable ? <RunApproval client={client} snap={snap} run={run} approval={a} agents={agents} onNavigate={onNavigate} onError={onError} /> : <ApprovalDetails input={a.input} />}</div>)}</>;
}

/** Die Mitschrift einer Antwort. Sie wächst, während der Agent schreibt, auch wenn er das am Server tut. */
function useTurnEvents(client: StoreClient, run: Rec<RunData>, revision: string): readonly [events: readonly StoredChatEvent[], setLoaded: (events: readonly StoredChatEvent[]) => void] {
  const [loaded, setLoaded] = useState<readonly StoredChatEvent[]>([]);
  const { chatID, status, instructions, result, startedAt } = run.data;
  useEffect(() => {
    if (!chatID) return;
    let live = true;
    client.chatLoad(chatID).then((c) => { if (live) setLoaded(c.events as StoredChatEvent[]); }, () => undefined);
    return () => { live = false; };
  }, [client, chatID, revision, status]);
  const events = useMemo(() => {
    const finished = isRunFinished(status);
    // Schon bevor (oder ohne dass) die Mitschrift da ist: Frage und Ergebnis stehen im Lauf selbst.
    const events: StoredChatEvent[] = loaded.length ? [...loaded] : [{ type: "userMessage", text: instructions ?? run.name, at: (startedAt + 978_307_200) * 1000 }];
    const last = events.at(-1)?.type;
    if (finished && last !== "result" && last !== "failed") {
      if (status === "done" && !loaded.length) events.push({ type: "result", text: result ?? "Done", isError: false });
      else if (status !== "done") events.push({ type: "failed", message: result ?? "The answer failed.", ...(status === "cancelled" ? { stopped: true } : {}) });
    }
    return events;
  }, [loaded, status, instructions, result, startedAt, run.name]);
  return [events, setLoaded];
}

const Turn = memo(function Turn({ info, onReading, waits, writable, onHandedOver, onGrow, ...p }: RunProps & {
  onReading: ((id: string, events: readonly StoredChatEvent[]) => void) | undefined;
  info: ChatInfo | undefined; /** Eine frühere Nachricht wird noch beantwortet. */ waits: boolean; /** Der erbetene Zugang liegt bereit (nur an der letzten Antwort). */ onHandedOver: ((names: readonly string[]) => void) | undefined; onGrow: () => void;
}) {
  const { run, client } = p, d = run.data;
  const [events, setEvents] = useTurnEvents(client, run, info ? `${info.updatedAt}:${info.events}` : "");
  // „Setze nach der Freigabe fort“ sagt der Runner dem Modell, nicht der Nutzer.
  const all = useTranscript(events).items;
  const items = useMemo(() => all.filter((i) => i.kind !== "user" || !i.agentPrompt), [all]);
  useLayoutEffect(onGrow, [items, events, d.status, onGrow]);
  useLayoutEffect(() => { onReading?.(run.id, events); }, [run.id, events, onReading]);
  const queued = d.status === "queued";
  const actions = useMemo<MessageActions>(() => onHandedOver ? { ...ACTIONS, handedOver: onHandedOver } : ACTIONS, [onHandedOver]);
  const retry = reviewRun(p.snap, run.id);
  const memory = useMemo(() => {
    if (!d.chatID || !writable) return undefined;
    const act = conversationMemory(client, d.chatID, setEvents), { onError } = p;
    const told = (doing: Promise<void>) => doing.catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
    return { memorySaved: act.memorySaved, saveMemory: (m) => told(act.saveMemory(m)), dismissMemory: (m) => told(act.dismissMemory(m)), undoMemory: (m) => told(act.undoMemory(m)) } satisfies MemoryActions;
  }, [client, d.chatID, setEvents, p.onError, writable]);
  // Wie im Chat: Was sich Based gemerkt hat, steht unter der Antwort.
  const plain = useContext(AnswerHooksContext);
  const hooks = useMemo<AnswerHooks>(() => ({
    ...plain,
    ...(memory && { turnExtras: () => <TurnBrainExtras events={events} brain={memory} /> }),
    reply: writable && d.status === "done" ? formReply(client, run, p.snap.runs) : undefined,
  }), [plain, memory, events, writable, d.status, client, run, p.snap.runs]);
  return <AnswerHooksContext.Provider value={hooks}><div className="talk-turn" data-object={"run:" + run.id} data-status={d.status}>
    {d.via === "mail" ? <p className="t-meta talk-via">By mail</p> : null}
    <ChatMessages client={client} items={items} running={!isRunFinished(d.status) && d.status !== "needsYou" && !(queued && waits)} approvals={[]} onAnswer={none} empty={null} actions={actions}
      decidedBelow={p.approvals.filter((a) => a.runID === run.id).map((a) => a.callID).join(" ")}
      onRetry={() => { if (writable && retry?.retry) void client.agents({ op: "retryRun", id: run.id, attempt: retry.attempt }).catch((e: unknown) => p.onError(e instanceof Error ? e.message : String(e))); else p.onError(retry?.blocked ?? "This answer can’t be retried. Send the message again."); }} />
    {queued ? waits ? <p className="t-desc" role="status">Next</p> : <RunWait run={d} now={p.now} /> : null}
    <Approvals {...p} writable={writable} />
  </div></AnswerHooksContext.Provider>;
});

const Background = memo(function Background(p: RunProps & { follow: (() => void) | undefined; team?: ConversationTeam | undefined }) {
  const { run, client, onNavigate } = p, d = run.data, finished = isRunFinished(d.status);
  const status = p.team?.status ?? d.status;
  const label = d.role === CHECK_IN_ROLE ? "Check-in" : d.title || run.name;
  // Ein Wochentag reicht im Verlauf nicht: derselbe Termin kommt Woche für Woche wieder.
  const when = d.kind === "schedule" ? dateAndTime(toMs(d.endedAt ?? d.startedAt), p.now) : "";
  const [expanded, setExpanded] = useState(false);
  const history = expanded ? [run, ...p.team?.parts ?? []].flatMap(item =>
    liveEntries(item, item.data.taskID ? p.snap.tasks.find(t => t.id === item.data.taskID) : undefined)
      .map(line => ({ ...line, agent: agentName(item.data.agentID, p.snap.agents ?? []) }))
  ).sort((a, b) => a.atMs - b.atMs) : [];
  const project = d.projectID ? p.snap.projects.find(item => item.id === d.projectID)?.name : undefined;
  const meta = [agentName(d.agentID, p.snap.agents ?? []), project, status === "done" ? "" : WORD[status] ?? status, when].filter(Boolean).join(" · ");
  return <section className="talk-task" aria-label={`Background task: ${label}${when ? " · " + when : ""}`} data-object={"run:" + run.id} data-status={status}>
    <BasedLinkRow label={label} icon={<StatusCircle state={circleOf(status)} size={16} />} meta={meta} onClick={() => onNavigate({ name: "agent", id: run.id })} />
    <BasedLinkRow label="Task history" expanded={expanded} icon={<Icon name={expanded ? "down" : "right"} size={16} />} onClick={() => setExpanded(!expanded)} />
    {expanded && <ol className="talk-history t-meta" aria-label="Task history">
      {history.map((event, index) => <li key={index}><time>{dateAndTime(event.atMs, p.now)}</time> · {event.agent} · {event.verb} {event.text}</li>)}
    </ol>}
    {d.pendingEffect && <p className="t-desc" role="status">Check the outcome of the external action before trying again.</p>}
    {finished ? null : <RunWait run={d} now={p.now} />}
    <Approvals {...p} />
    {p.team?.parts.map(part => <div className="talk-part" key={part.id} data-object={"run:" + part.id}>
      <BasedLinkRow label={part.data.title || part.name} meta={agentName(part.data.agentID, p.snap.agents ?? []) + " · " + (WORD[part.data.status] ?? part.data.status)}
        icon={<StatusCircle state={circleOf(part.data.status)} size={16} />} onClick={() => onNavigate({ name: "agent", id: part.id })} />
      <Approvals {...p} run={part} />
      {isRunFinished(part.data.status) && part.data.result && <div className="chat-text"><AnswerMarkdown text={part.data.result} streaming={false} /></div>}
    </div>)}
    {finished && d.result ? <div className="chat-text"><ArtifactText text={d.result} render={(text) => <AnswerMarkdown text={text} streaming={false} />} /></div> : null}
    {finished ? <div className="thread-actions">
      {p.follow && status === "done" && !d.quiet && (d.result?.trim() || p.team?.parts.some(part => part.data.result?.trim()))
        ? <BasedButton label="Follow up" variant="ghost" onClick={p.follow} /> : null}
      <WrittenPages client={client} run={run} skip={d.taskRowID} onOpen={(id) => onNavigate({ name: "page", id })} /></div> : null}
  </section>;
});

const WORD: Partial<Record<RunData["status"], string>> = { queued: "Queued", running: "Working", needsYou: "Needs you", done: "Done", failed: "Failed", cancelled: "Stopped" };
