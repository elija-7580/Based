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
import { homeCommands } from "../components/useComposeCommands.js";
import { continueAnswer, saveAnswer } from "../home/answers.js";
import { dismissedCards } from "../home/hooks.js";
import { TaskCard } from "../home/TaskCard.js";
import { Icon, type IconName } from "../icons.js";
import { linkOf } from "../shell/objects.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { answerSources } from "./answerSources.js";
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

export function PhoneAsk({ client, taskID, page, create, onClose, onNavigate }: PhoneAskProps) {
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
  return <BasedDialog open title={card ? card.input : "Ask Based"} onClose={onClose} testID="phone-ask-sheet">
    {card ? <TaskCard card={card} projectName={projectName} answerView={card.answer === undefined ? undefined : <AnswerMarkdown text={card.answer} streaming={false} />}
      onAnswer={(o) => act(() => rt.runner.answer(card.id, o))} onConfirm={() => act(() => rt.runner.confirm(card.id))} onFile={() => act(() => rt.runner.dismiss(card.id))}
      onUndo={() => act(() => rt.runner.undo(card.id))} onRetry={() => act(() => rt.runner.retry(card.id))}
      onClose={() => { dismissedCards.add(card.id); onClose(); }} onOpenPage={(id) => leave({ name: "page", id })}
      onSaveAsPage={() => act(async () => { const id = await saveAnswer(client, card); if (id) leave({ name: "page", id }); })}
      onContinueInChat={() => act(async () => { await continueAnswer(client, card); onClose(); })}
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
