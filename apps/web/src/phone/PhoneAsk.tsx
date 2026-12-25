// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Ask Based“ am Telefon (Elijá, 24.12.2026: „kurze anfragen“): ein Blatt über dem, was man gerade ansieht. Feld mit
// Tastatur, drei Vorschläge, und nach dem Senden steht die Antwort an derselben Stelle. Der Auftrag gehört dem
// Hauptagenten: Schließt man das Blatt oder legt das Telefon weg, läuft er weiter, die Antwort steht dann auf Home.
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { SkillRecord } from "@based/brain";
import { taskCard, type TaskCardView } from "@based/brain/home";
import { BrainClient } from "../brain/client.js";
import { feel } from "@based/ui/native";
import { BasedChip, BasedDialog, BasedPhoneRow } from "@based/ui/astryx";
import { AnswerMarkdown } from "../chat/ChatMessages.js";
import { Composer } from "../components/Composer.js";
import { ModelState } from "../components/ModelState.js";
import type { PaletteCommand } from "../components/NewPalette.js";
import { composeCommandHits, homeCommands } from "../components/useComposeCommands.js";
import { continueAnswer, saveAnswer } from "../home/answers.js";
import { dismissedCards } from "../home/hooks.js";
import { TaskCard } from "../home/TaskCard.js";
import { Icon, type IconName } from "../icons.js";
import { linkOf, objectFromLink, routeOfObject } from "../shell/objects.js";
import { composerDraft } from "../shell/composerDraft.js";
import { editShownMentions, insertMention, readMentions, shownMentions } from "../shell/composeMention.js";
import { objectNoun } from "../shell/objectDirectory.js";
import { OBJECT_ICON, useObjectHits } from "../components/ObjectPicker.js";
import { mentionTypes } from "../components/useComposeMention.js";
import { nativeRows, symbolLead, useNativePart } from "../mobile/nativeScreens.js";
import { useModel } from "../ai/model.js";
import { aiConfig } from "../chat/aiConfig.js";
import type { CircleState } from "@based/ui";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { answerSources } from "./answerSources.js";
import { answerBlocks } from "./answerBlocks.js";
import { askButtons, askLines, mentionAt } from "./askCard.js";
import { aboutPage, questionOnly } from "./phoneEvents.js";

const IDEAS: readonly { icon: IconName; text: string }[] = [
  { icon: "calendar", text: "What is on today?" }, { icon: "inbox", text: "What needs me right now?" }, { icon: "mail", text: "Sum up my unread mail" },
];
const PAGE_IDEAS: readonly { icon: IconName; text: string }[] = [
  { icon: "page", text: "Sum this page up" }, { icon: "tasks", text: "List the open tasks in here" }, { icon: "edit", text: "What is missing in here?" },
];

const SOURCE_ICON: Readonly<Record<string, IconName>> = { task: "tasks", person: "person", company: "buildings", call: "phone", mail: "mail", event: "calendar", file: "attach", folder: "folder", chat: "chat", run: "agent", agent: "agent" };

export interface PhoneAskProps {
  client: StoreClient;
  /** Antwort auf diesen Auftrag zeigen; fehlt sie, ist das Blatt leer. */
  taskID?: string | undefined;
  /** Die Seite, von der aus gefragt wird. */
  page?: { id: string; title: string } | undefined;
  /** Was „/“ anlegen kann, dieselben Befehle wie auf Home am Rechner. */
  create?: readonly PaletteCommand[] | undefined;
  onClose: () => void;
  onNavigate: (r: Route) => void;
}

/** Was das Blatt weiß und kann. Gezeichnet wird es hier (`PhoneAsk`) oder in der iPhone-App von SwiftUI (`NativeAsk`). */
function usePhoneAsk({ client, taskID, page, create, onClose, onNavigate }: PhoneAskProps) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const snap = state.agents;
  const [asked, setAsked] = useState(taskID);
  const [withPage, setWithPage] = useState(true);
  const about = withPage ? page : undefined;
  const [error, setError] = useState<string>();
  const projectName = (id: string) => snap?.projects.find((p) => p.id === id)?.name;
  const card = useMemo<TaskCardView & { asked: string } | undefined>(() => {
    const t = asked && snap?.tasks.find((x) => x.id === asked);
    if (!t || !snap) return undefined;
    const view = taskCard(t, snap.runs, projectName);
    return { ...view, input: questionOnly(view.input), asked: t.data.input };
  }, [asked, snap]);
  const writable = state.ready && state.status.state !== "readonly";
  const act = (f: () => Promise<unknown> | unknown) => {
    setError(undefined);
    void Promise.resolve().then(f).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  useEffect(() => {
    let live = true;
    void new BrainClient(client).skills().then((list) => { if (live) setSkills(list); }, () => undefined);
    return () => { live = false; };
  }, [client]);
  // Ein Befehl führt woanders hin: das Blatt schließt vorher.
  const commands = homeCommands((create ?? []).map((c) => ({ ...c, run: () => { onClose(); c.run(); } })), skills);
  // Auch ein Link im Text der Antwort führt weg: das Blatt gibt den Schirm dann frei.
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const gone = () => close();
    window.addEventListener("hashchange", gone);
    return () => window.removeEventListener("hashchange", gone);
  }, []);
  // Kam die Antwort, während das Blatt offen ist, spürt man es, auch ohne hinzusehen.
  const answered = card ? card.answer !== undefined : undefined, before = useRef(answered);
  useEffect(() => { if (before.current === false && answered) feel("light"); before.current = answered; }, [answered]);
  const sources = card?.answer === undefined ? [] : answerSources(card.answer, card.asked);
  const leave = (r: Route) => { onClose(); onNavigate(r); };
  const send = async (text: string) => {
    if (!writable) return false;
    setError(undefined);
    feel("light");
    const task = await rt.submit(about ? aboutPage(text, about.title, linkOf({ type: "page", id: about.id })) : text);
    setAsked(task.id);
    return true;
  };
  const save = () => act(async () => { const id = card && await saveAnswer(client, card); if (id) leave({ name: "page", id }); });
  const chat = () => act(async () => { if (card) await continueAnswer(client, card); onClose(); });
  return { rt, ui, card, projectName, writable, act, commands, sources, leave, send, about, withPage, setWithPage, error, save, chat };
}

export function PhoneAsk(props: PhoneAskProps) {
  const { client, taskID, page, onClose } = props;
  const { rt, ui, card, projectName, writable, act, commands, sources, leave, send, about, withPage, setWithPage, error, save, chat } = usePhoneAsk(props);
  return <BasedDialog open title={card ? card.input : "Ask Based"} onClose={onClose} testID="phone-ask-sheet">
    {card ? <TaskCard card={card} projectName={projectName} answerView={card.answer === undefined ? undefined : <AnswerMarkdown text={card.answer} streaming={false} />}
      onAnswer={(o) => act(() => rt.runner.answer(card.id, o))} onConfirm={() => act(() => rt.runner.confirm(card.id))} onFile={() => act(() => rt.runner.dismiss(card.id))}
      onUndo={() => act(() => rt.runner.undo(card.id))} onRetry={() => act(() => rt.runner.retry(card.id))}
      onClose={() => { dismissedCards.add(card.id); onClose(); }} onOpenPage={(id) => leave({ name: "page", id })}
      onSaveAsPage={save}
      onContinueInChat={chat}
      onRaiseBudget={() => leave({ name: "settings", page: "agents" })} onSetUpModel={leave} modelReady={ui.ready}
      onOpenRun={(id) => leave({ name: "agent", id })} onOpenProject={(id) => leave({ name: "project", id })} />
      : <section className="phone-ideas" aria-label="Suggestions">{(about ? PAGE_IDEAS : IDEAS).map((s) =>
        <BasedPhoneRow key={s.text} lead={<Icon name={s.icon} size={20} />} title={s.text} onClick={() => act(() => send(s.text))} />)}</section>}
    {sources.length ? <section className="phone-sources" aria-label="Sources"><h2>Sources</h2><div className="phone-group">{sources.map((s) =>
      <BasedPhoneRow key={s.key} lead={<Icon name={SOURCE_ICON[s.type] ?? "page"} size={20} />} title={s.title} testID="phone-source" onClick={() => leave(s.route)} />)}</div></section> : null}
    {/* Auch unter einer Antwort: Die nächste Frage nimmt die Seite wieder mit, das soll man sehen und abwählen können. */}
    {page ? <BasedChip label={`About “${page.title}”`} pressed={withPage} onChange={setWithPage} /> : null}
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
    <Composer client={client} showDetails={false} onSubmit={send} disabled={!writable} inputID="phone-ask-input" draftKey="phone-ask" commands={commands} autoFocus={!taskID}
      label="Ask Based" placeholder={card ? "Ask something else…" : about ? "Ask about this page…" : "Ask Based…"}
      notice={ui.ready ? null : <ModelState context="planner" ready={ui.ready} onSetup={leave} />} />
  </BasedDialog>;
}

const PHASE: Readonly<Record<string, CircleState>> = { received: "open", understanding: "running", executing: "running", handedOff: "running", question: "needs", proposal: "needs", done: "done", answered: "done", undone: "stopped", fallback: "failed" };

/** Dasselbe Blatt aus SwiftUI (apps/mobile/ios/App/Screens/AskSheet.swift): Feld, Vorschläge für „/“ und „@“, Antwort. */
export function NativeAsk(props: PhoneAskProps) {
  const { client, page, onClose } = props;
  const { rt, ui, card, projectName, writable, act, commands, sources, leave, send, about, setWithPage, error, save, chat } = usePhoneAsk(props);
  const config = aiConfig(), model = useModel(config);
  useEffect(() => { if (!ui.ready && !config.getState().loaded) void config.load(); }, [config, ui.ready]);
  const draft = useMemo(() => composerDraft("phone-ask"), []);
  // Die Hülle hält, was man sieht („@Titel“); hier steht dieselbe Nachricht mit Links.
  const [text, setText] = useState(draft.read);
  const [given, setGiven] = useState(() => ({ text: shownMentions(text), rev: 0 }));
  const [cursor, setCursor] = useState(0);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string>();
  const shown = shownMentions(text);
  const latest = useRef(text);
  const write = (next: string) => { latest.current = next; draft.write(next); setText(next); };
  const put = (next: string) => { write(next); setGiven((g) => ({ text: shownMentions(next), rev: g.rev + 1 })); setCursor(shownMentions(next).length); };
  const typed = mentionAt(shown, cursor);
  // Eine fertige Erwähnung sucht nicht weiter.
  const at = typed !== undefined && [...readMentions(text)].some((m) => shown.startsWith("@" + m.label, typed)) ? undefined : typed;
  const found = useObjectHits(client, at === undefined ? "" : shown.slice(at + 1, cursor), mentionTypes, [], 6);
  const rows = nativeRows();
  const suggest = at !== undefined ? found.hits.map((h) => rows.row({ id: `${h.type}:${h.id}`, title: h.title, detail: h.type === "run" ? "Agent run" : objectNoun(h.type), lead: symbolLead(OBJECT_ICON[h.type] ?? "link") },
    () => { const next = insertMention(shown, [at, cursor], h); put(editShownMentions(text, next.text).text); }))
    : composeCommandHits(shown, commands).slice(0, 6).map((c) => rows.row({ id: c.id, title: c.title, lead: symbolLead(c.icon), ...(c.kind ? { detail: c.kind } : {}) }, () => { put(c.insert ?? ""); c.run?.(); }));
  const submit = async (value: string) => {
    if (!value.trim() || sending || !writable) return;
    setSending(true);
    setFailed(undefined);
    try { if (await send(value) && value === latest.current) put(""); }
    catch (e) { feel("error"); setFailed(`Not sent. ${e instanceof Error ? e.message : String(e)}`); }
    finally { setSending(false); }
  };
  const buttons = card ? askButtons(card, projectName) : [];
  const press: Record<string, () => void> = !card ? {} : {
    file: () => act(() => rt.runner.dismiss(card.id)), confirm: () => act(() => rt.runner.confirm(card.id)), undo: () => act(() => rt.runner.undo(card.id)), retry: () => act(() => rt.runner.retry(card.id)),
    save, chat, budget: () => leave({ name: "settings", page: "agents" }), run: () => { if (card.runID) leave({ name: "agent", id: card.runID }); },
    page: () => { if (card.pageID) leave({ name: "page", id: card.pageID }); }, row: () => { if (card.taskRowID) leave({ name: "page", id: card.taskRowID }); },
    project: () => { if (card.projectID) leave({ name: "project", id: card.projectID }); }, dismiss: () => { dismissedCards.add(card.id); onClose(); },
  };
  const answered = card?.answer !== undefined;
  const missing = !ui.ready && config.getState().loaded && !model.checking && !model.ready;
  useNativePart("ask", {
    title: card ? card.input : "Ask Based", placeholder: card ? "Ask something else…" : about ? "Ask about this page…" : "Ask Based…", writable, sending, working: !!card && PHASE[card.phase] === "running",
    ideas: card ? [] : (about ? PAGE_IDEAS : IDEAS).map((s) => rows.row({ id: "idea:" + s.text, title: s.text, lead: symbolLead(s.icon) }, () => submit(s.text))),
    ...(page ? { about: { title: page.title, on: !!about } } : {}), suggest, draft: given,
    ...(card && !answered ? { status: { state: PHASE[card.phase] ?? "open", text: card.head } } : {}),
    steps: !card || answered ? [] : [
      ...card.plan.map((a) => ({ id: "plan:" + a.id, title: a.label, lead: { state: a.applied ? "done" as const : "open" as const }, ...(a.blocked ? { detail: "Blocked" } : a.needsOK && !a.applied ? { detail: "Needs your OK" } : {}) })),
      ...(card.phase === "question" ? card.reviewSteps ?? [] : []).map((s) => rows.row({ id: "step:" + s.id, title: s.title, detail: s.status, lead: { state: "needs" } }, () => leave({ name: "agent", id: s.id }))),
    ],
    lines: card ? askLines(card) : [], answer: answered ? answerBlocks(card.answer!) : [], buttons,
    sources: sources.map((s) => rows.row({ id: s.key, title: s.title, lead: symbolLead(SOURCE_ICON[s.type] ?? "page") }, () => leave(s.route))),
    ...(missing ? { notice: config.serverModel() !== undefined ? { text: model.fix ?? "Model unavailable. Check your connection or sign-in." } : { text: "New requests will wait.", button: "Set up a model" } } : {}),
    ...(failed ?? error ? { error: (failed ?? error)! } : {}),
  }, {
    ...rows.on, close: onClose, about: () => setWithPage(!about), model: () => leave({ name: "settings", page: "agents" }),
    type: (value: string, to: number) => { write(editShownMentions(latest.current, value).text); setCursor(to); },
    send: (value: string) => { const next = editShownMentions(latest.current, value).text; write(next); void submit(next); },
    press: (id: string) => { if (id.startsWith("option:") && card) act(() => rt.runner.answer(card.id, id.slice(7))); else press[id]?.(); },
    link: (href: string) => { const ref = objectFromLink(href), route = ref && routeOfObject(ref); if (route) leave(route); },
  });
  return null;
}
