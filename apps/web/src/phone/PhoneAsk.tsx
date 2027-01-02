// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Ask Based“ am Telefon (Elijá, 24.12.2026: „kurze anfragen“): ein Blatt über dem, was man gerade ansieht. Feld mit
// Tastatur, drei Vorschläge, und nach dem Senden steht die Antwort an derselben Stelle. Der Auftrag gehört dem
// Hauptagenten: Schließt man das Blatt oder legt das Telefon weg, läuft er weiter, die Antwort steht dann auf Home.
import { useNativeDictation } from "../mobile/nativeDictation.js";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { citationTarget, type SkillRecord } from "@based/brain";
import { taskCard, type TaskCardView } from "@based/brain/home";
import { BrainClient } from "../brain/client.js";
import { jumpToBlock } from "../brain/jump.js";
import { feel } from "@based/ui/native";
import { BasedChip, BasedDialog, BasedPhoneRow } from "@based/ui/astryx";
import { AnswerMarkdown } from "../chat/ChatMessages.js";
import { answerOnce, answerTurn, isAnswering, useAnswering } from "../components/answering.js";
import { Composer } from "../components/Composer.js";
import { ModelState } from "../components/ModelState.js";
import type { PaletteCommand } from "../components/NewPalette.js";
import { composeCommandHits, homeCommands } from "../components/useComposeCommands.js";
import { continueAnswer, saveAnswer } from "../home/answers.js";
import { dismissedCards } from "../home/hooks.js";
import { TaskCard } from "../home/TaskCard.js";
import { Icon, type IconName } from "../icons.js";
import { objectNoun } from "../shell/objectDirectory.js";
import { linkOf, objectFromLink, routeOfObject } from "../shell/objects.js";
import { useNativeDraft } from "../mobile/nativeDraft.js";
import { picture } from "../mobile/nativePicture.js";
import { nativeRows, symbolLead, useNativePart, type NativeBlock } from "../mobile/nativeScreens.js";
import { useModel } from "../ai/model.js";
import { aiConfig } from "../chat/aiConfig.js";
import type { CircleState } from "@based/ui";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { useAskMenu, withSkill } from "./askMenu.js";
import { answerSources } from "./answerSources.js";
import { answerBlocks } from "./answerBlocks.js";
import { askButtons, askLines } from "./askCard.js";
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
  // Jeder Frage ihr Fehler: Was bei der vorigen noch unterwegs war und scheitert, steht nicht unter der nächsten.
  const [errors, setErrors] = useState<Record<string, string | undefined>>({}), error = errors[asked ?? ""];
  const setError = (text: string | undefined) => setErrors((now) => ({ ...now, [asked ?? ""]: text }));
  const projectName = (id: string) => snap?.projects.find((p) => p.id === id)?.name;
  const card = useMemo<TaskCardView & { asked: string } | undefined>(() => {
    const t = asked && snap?.tasks.find((x) => x.id === asked);
    if (!t || !snap) return undefined;
    const view = taskCard(t, snap.runs, projectName);
    return { ...view, input: questionOnly(view.input), asked: t.data.input };
  }, [asked, snap]);
  const writable = state.ready && state.status.state !== "readonly";
  /** Sagt, ob es gelang. */
  const act = (f: () => Promise<unknown> | unknown, current: () => boolean = () => true): Promise<boolean> => {
    setError(undefined);
    return Promise.resolve().then(f).then(() => true, (e: unknown) => { if (current()) setError(e instanceof Error ? e.message : String(e)); return false; });
  };
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  useEffect(() => {
    let live = true;
    void new BrainClient(client).skills().then((list) => { if (live) setSkills(list); }, () => undefined);
    return () => { live = false; };
  }, [client]);
  // Ein Befehl führt woanders hin: das Blatt schließt vorher.
  const commands = homeCommands((create ?? []).map((c) => ({ ...c, run: () => { onClose(); c.run(); } })), skills);
  // Kam die Antwort, während das Blatt offen ist, spürt man es, auch ohne hinzusehen.
  const answered = card ? card.answer !== undefined : undefined, before = useRef(answered);
  useEffect(() => { if (before.current === false && answered) feel("light"); before.current = answered; }, [answered]);
  const sources = card?.answer === undefined ? [] : answerSources(card.answer, card.asked, (ref) => (ref.type === "page" ? state.titles.get(ref.id)?.trim() : undefined) || objectNoun(ref.type));
  // Wird etwas erst fertig, wenn dieses Blatt schon zu ist, gehört der Schirm längst etwas anderem, vielleicht dem nächsten Blatt.
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const leave = (r: Route) => { onClose(); onNavigate(r); };
  const send = async (text: string, projectID?: string) => {
    if (!writable) return false;
    setError(undefined);
    feel("light");
    const task = await rt.submit(about ? aboutPage(text, about.title, linkOf({ type: "page", id: about.id })) : text, projectID ? { projectID } : {});
    setAsked(task.id);
    return true;
  };
  const save = () => act(async () => { const id = card && await saveAnswer(client, card); if (id && open.current) leave({ name: "page", id }); });
  const chat = () => act(async () => { if (card) await continueAnswer(client, card, () => open.current); if (open.current) onClose(); });
  return { rt, ui, card, projectName, writable, act, commands, skills, sources, leave, send, about, withPage, setWithPage, error, setError, save, chat };
}

export function PhoneAsk(props: PhoneAskProps) {
  const { client, taskID, page, onClose } = props;
  const { rt, ui, card, projectName, writable, act, commands, sources, leave, send, about, withPage, setWithPage, error, save, chat } = usePhoneAsk(props);
  return <BasedDialog open title={card ? card.input : "Ask Based"} onClose={onClose} testID="phone-ask-sheet">
    {card ? <TaskCard card={card} projectName={projectName} answerView={card.answer === undefined ? undefined : <AnswerMarkdown text={card.answer} streaming={false} />}
      projects={client.getState().agents?.projects} onAnswer={(o, context) => act(() => context ? rt.runner.answer(card.id, o, context) : rt.runner.answer(card.id, o), answerTurn(card.id))} onConfirm={() => act(() => rt.runner.confirm(card.id))} onFile={() => act(() => rt.runner.dismiss(card.id))}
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
    {page ? <div><BasedChip label="This page" pressed={withPage} onChange={setWithPage} /></div> : null}
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
    <Composer client={client} showDetails={false} onSubmit={send} disabled={!writable} inputID="phone-ask-input" draftKey="phone-ask" commands={commands} autoFocus={!taskID}
      label="Ask Based" placeholder={card ? "Ask something else…" : "Ask anything…"}
      notice={ui.ready ? null : <ModelState context="planner" ready={ui.ready} onSetup={leave} />} />
  </BasedDialog>;
}

/** Zählt jeden Stand eines Auftrags, der im Blatt stand, auch über mehrere Blätter. */
let states = 0;

const PHASE: Readonly<Record<string, CircleState>> = { received: "open", understanding: "running", executing: "running", handedOff: "running", question: "needs", proposal: "needs", done: "done", answered: "done", undone: "stopped", fallback: "failed" };

/** Was im Workspace etwas ändert. Wer nur lesen darf, bekommt die Knöpfe nicht, die nur weiterführen, bleiben. */
const WRITES = /^(option:|(file|confirm|undo|retry|save|chat)$)/;

/** Dasselbe Blatt aus SwiftUI (apps/mobile/ios/App/Screens/AskSheet.swift): Feld, Vorschläge für „/“ und „@“, Antwort. */
export function NativeAsk(props: PhoneAskProps) {
  const { client, page, onClose } = props;
  const { rt, ui, card, projectName, writable, act, commands, skills, sources, leave, send, about, setWithPage, error, setError, save, chat } = usePhoneAsk(props);
  const config = aiConfig(), model = useModel(config);
  useEffect(() => { if (!config.getState().loaded) void config.load(); void config.loadPlanModels(); }, [config]);
  const picks = useAskMenu({ client, config, skills, leave, onError: setError });
  const { shown, given, latest, put, type, mentions, stale } = useNativeDraft(client, "phone-ask");
  const [sending, setSending] = useState(false), onWay = useRef(false);
  const rows = nativeRows();
  const suggest = mentions(rows)
    ?? composeCommandHits(shown, commands).slice(0, 6).map((c) => rows.row({ id: c.id, title: c.title, lead: symbolLead(c.icon), ...(c.kind ? { detail: c.kind } : {}) }, () => {
      // Ein Skill steht am Handy als Marke über dem Text, wie im Chat.
      const skill = skills.find((s) => "skill-" + s.id === c.id);
      if (skill) picks.setSkill(skill.id);
      put(skill ? "" : c.insert ?? "");
      c.run?.();
    }));
  const submit = async (value: string) => {
    // Sofort gesperrt: Der zweite Tipp kommt, bevor neu gezeichnet ist.
    if (!value.trim() || onWay.current || !writable) return;
    onWay.current = true;
    setSending(true);
    try { if (await send(withSkill(picks.skill?.name, value), picks.project?.id)) { picks.setSkill(undefined); if (value === latest.current) put(""); } }
    catch (e) { feel("error"); setError(`Not sent. ${e instanceof Error ? e.message : String(e)}`); }
    finally { onWay.current = false; setSending(false); }
  };
  const buttons = (card ? askButtons(card, projectName) : []).filter((b) => writable || !WRITES.test(b.id));
  // Ändert sich irgendetwas an dem, was zu lesen war, ist es ein neuer Stand, und ein Tipp auf den alten zählt nicht.
  const read = card ? JSON.stringify(card) : "", state = useRef({ read: "", key: "" });
  if (state.current.read !== read) state.current = { read, key: card ? `${card.id}:${++states}` : "" };
  const answering = useAnswering(card?.id ?? "");
  const key = state.current.key, pressed = useRef(""), [pressing, setPressing] = useState("");
  const press: Record<string, () => unknown> = !card ? {} : {
    file: () => act(() => rt.runner.dismiss(card.id)), confirm: () => act(() => rt.runner.confirm(card.id)), undo: () => act(() => rt.runner.undo(card.id)), retry: () => act(() => rt.runner.retry(card.id)),
    save, chat, budget: () => leave({ name: "settings", page: "agents" }), run: () => { if (card.runID) leave({ name: "agent", id: card.runID }); },
    page: () => { if (card.pageID) leave({ name: "page", id: card.pageID }); }, row: () => { if (card.taskRowID) leave({ name: "page", id: card.taskRowID }); },
    project: () => { if (card.projectID) leave({ name: "project", id: card.projectID }); }, dismiss: () => { dismissedCards.add(card.id); onClose(); },
  };
  const answered = card?.answer !== undefined;
  // Von einer Antwort aus einer Trennlinie bliebe nichts zu zeichnen. Das sagt das Blatt, statt nur Knöpfe zu zeigen.
  const blocks = answered ? answerBlocks(card.answer!) : [], said: NativeBlock[] = answered && !blocks.length ? [{ kind: "text", text: "This answer is empty." }] : blocks;
  const missing = !ui.ready && config.getState().loaded && !model.checking && !model.ready;
  const dictate = useNativeDictation(key, writable && !sending);
  useNativePart("ask", {
    key, title: card ? card.input : "Ask Based", placeholder: card ? "Ask something else…" : about ? "Ask about this page…" : "Ask Based…", writable, sending, working: !!card && PHASE[card.phase] === "running",
    ideas: card ? [] : (about ? PAGE_IDEAS : IDEAS).map((s) => rows.row({ id: "idea:" + s.text, title: s.text, lead: symbolLead(s.icon) }, () => submit(s.text))),
    ...(page ? { about: { title: page.title, on: !!about } } : {}), suggest, draft: given, ...(writable ? { menu: picks.menu } : {}), ...(picks.chips.length ? { chips: picks.chips } : {}),
    ...(card && !answered ? { status: { state: PHASE[card.phase] ?? "open", text: card.head } } : {}),
    steps: !card || answered ? [] : [
      ...card.plan.map((a) => ({ id: "plan:" + a.id, plain: true as const, title: a.label, lead: { state: a.applied ? "done" as const : "open" as const }, ...(a.blocked ? { detail: "Blocked" } : a.needsOK && !a.applied ? { detail: "Needs your OK" } : {}) })),
      ...(card.phase === "question" ? card.reviewSteps ?? [] : []).map((s) => rows.row({ id: "step:" + s.id, title: s.title, detail: s.status, lead: { state: "needs" } }, () => leave({ name: "agent", id: s.id }))),
    ],
    lines: card ? askLines(card) : [], answer: said,
    // Solange ein Tipp unterwegs ist, sehen auch die anderen Knöpfe so aus, wie sie sind: gesperrt.
    buttons: pressing === key || answering ? buttons.map((b) => ({ ...b, disabled: true as const })) : buttons,
    sources: sources.map((s) => rows.row({ id: s.key, title: s.title, lead: symbolLead(SOURCE_ICON[s.type] ?? "page") }, () => leave(s.route))),
    ...(missing ? { notice: config.serverModel() !== undefined ? { text: model.fix ?? "Model unavailable. Check your connection or sign-in." } : { text: "New requests will wait.", button: "Set up a model" } } : {}),
    ...(error ? { error } : {}),
  }, {
    ...rows.on, dictate, image: picture,
    // Weggezogen wurde das Blatt dieser Frage. Steht hier schon die nächste, bleibt sie.
    close: (of?: string) => { if (!of || of.split(":")[0] === (card?.id ?? "")) onClose(); }, about: () => setWithPage(!about), menu: picks.pick, chip: picks.drop, model: () => leave({ name: "settings", page: "agents" }),
    type, send: (value: string, rev?: number) => { if (!stale(rev)) void submit(type(value)); },
    // Je Stand zählt ein Tipp, bis er scheitert: Doppelt getippt legte „Save as page“ sonst zwei Seiten an.
    press: async (id: string, of: string) => {
      const option = id.startsWith("option:");
      const run = option ? () => answerOnce(card!.id, () => act(() => rt.runner.answer(card!.id, id.slice(7), card!.question?.acceptance), answerTurn(card!.id))) : press[id];
      if (!card || !run || of !== key || isAnswering(card.id) || pressed.current === key || !writable && WRITES.test(id)) return;
      // Für Antworten sperrt schon `answerOnce`, und zwar mit Obergrenze, falls eine nie ankommt.
      if (option) return void await run();
      pressed.current = key;
      setPressing(key);
      if (await run() === false && pressed.current === key) { pressed.current = ""; setPressing(""); }
    },
    link: (href: string) => {
      const cited = href.startsWith("based-cite:") ? citationTarget(href) : undefined;
      if (cited) { onClose(); jumpToBlock(cited.pageID, cited.blockID); return; }
      if (href.startsWith("#")) { onClose(); window.location.hash = href; return; }
      const ref = objectFromLink(href), route = ref && routeOfObject(ref); if (route) leave(route);
    },
  });
  return null;
}
