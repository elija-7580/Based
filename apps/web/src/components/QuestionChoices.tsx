// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useRef, useState } from "react";
import { BasedButton, BasedCheck, BasedField } from "@based/ui/astryx";
import type { AgentSnapshot, TaskAnswerContext } from "@based/brain";
import type { TaskCardView } from "@based/brain/home";
import { answerOnce, useAnswering } from "./answering.js";
import "./questionChoices.css";

export type AnswerContext = TaskAnswerContext;
type Props = {
  /** Auftrag, dem die Antwort gilt: Die Sperre während einer Antwort überlebt so auch eine neue Karte mit neuem Ergebnis. */
  taskID?: string;
  question: NonNullable<TaskCardView["question"]>;
  projects?: AgentSnapshot["projects"];
  disabled?: boolean;
  onAnswer: (text: string, context?: AnswerContext) => unknown;
};

const projectOption = /^(?:a project|an existing project|ein projekt|ein bestehendes projekt|projekt|project)$/i;
const projectQuestion = /\b(?:which project|welches projekt|in welchem projekt|zu welchem projekt)\b/i;

/** Only a planner's ask can accept new input. Reviews, approvals and GitHub decisions keep their exact choices. */
export function QuestionChoices({ taskID = "", question, projects, disabled, onAnswer }: Props) {
  const [mode, setMode] = useState<"project" | "custom">();
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [picks, setPicks] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const sendingNow = useRef(false);
  const [error, setError] = useState<string>();
  const ask = question.clarification;
  const answering = useAnswering(taskID);
  const busy = disabled || sending || answering;
  const options = [...new Set(question.options.filter(o => o !== "File as note"))];
  const available = ask?.allowProject ? projects?.filter(p => p.data.status === "active") ?? [] : [];
  const matches = available.filter(p => p.name.toLowerCase().includes(query.trim().toLowerCase()));
  const target = (o: string) => ask?.allowProject && (projectOption.test(o.trim()) ||
    (projectQuestion.test(question.text) && available.some(p => p.name === o)));
  // Für einen Auftrag sperrt `answerOnce`, und zwar mit Obergrenze: Eine eigene Sperre bliebe zu, wenn die Antwort nie ankommt.
  const hold = (on: boolean) => { if (!taskID) { sendingNow.current = on; setSending(on); } };
  const send = async (text: string, projectID?: string) => {
    if (busy || sendingNow.current || !text.trim()) return;
    hold(true);
    setError(undefined);
    const answer = () => ask ? onAnswer(text.trim(), { questionAt: ask.questionAt, ...(projectID ? { projectID } : {}) })
      : question.acceptance ? onAnswer(text, question.acceptance) : onAnswer(text);
    try { await (taskID ? answerOnce(taskID, answer) : answer()); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not send. Try again."); }
    finally { hold(false); }
  };
  const choose = (o: string) => {
    if (!target(o)) return void send(o);
    const exact = available.filter(p => p.name === o);
    if (!projectOption.test(o.trim()) && exact.length === 1) return void send(o, exact[0]!.id);
    setQuery(projectOption.test(o.trim()) ? "" : o);
    setMode("project");
  };
  const many = ask?.multiple && !options.some(target);
  const custom = draft.trim();
  const combined = [...picks, ...(mode === "custom" && custom ? [custom] : [])].join("\n");
  const invalid = combined.length > 1000 || custom === "File as note";
  return <div className="question-choices" role="group" aria-label={ask ? "Answer the question" : "Available actions"}>
    {mode === "project" ? <>
      <BasedField label="Search projects" type="search" autoFocus value={query} onChange={setQuery} />
      {!matches.length && <span className="t-desc">{available.length ? "No matching projects." : "No active projects. Give a different answer or cancel."}</span>}
      {matches.map(p => <BasedButton key={p.id} disabled={busy}
        label={available.some(other => other.id !== p.id && other.name === p.name) ? p.name + " · " + (p.data.goal ? p.data.goal + " · " : "") + p.id : p.name}
        onClick={() => void send(p.name, p.id)} />)}
    </> : <>
      {(many || !mode) && options.map(o => many
        ? <BasedCheck key={o} label={o} disabled={busy} checked={picks.includes(o)}
            onChange={on => setPicks(old => on ? [...old, o] : old.filter(x => x !== o))} />
        : <BasedButton key={o} label={o} disabled={busy} onClick={() => choose(o)} />)}
      {ask && !mode && <BasedButton label="Other answer" variant="ghost" disabled={busy} onClick={() => setMode("custom")} />}
      {mode === "custom" && <BasedField label="Your answer" autoFocus value={draft} onChange={setDraft} />}
      {invalid && <span role="alert" className="t-desc">{custom === "File as note" ? "Use File as note separately to end this request." : "Keep your answer under 1,000 characters."}</span>}
      {(many || mode === "custom") && <BasedButton label="Send answer" disabled={busy || !combined || invalid} onClick={() => void send(combined)} />}
    </>}
    {mode && <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => { setMode(undefined); setError(undefined); }} />}
    {error && <span role="alert" className="t-desc">{error}</span>}
  </div>;
}
