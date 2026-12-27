// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { ModelName } from "../connections/ConnectionIcon.js";
import { AgentText } from "../components/AgentText.js";
import { guarded } from "../shell/ViewBoundary.js";
import { useEffect, useRef, useState } from "react";
import { BasedButton, BasedCheck, BasedDialog, BasedTextArea } from "@based/ui/astryx";
import { brainChatOf } from "../brain/setup.js";
import type { AiConfig, ModelChoice } from "./aiConfig.js";
import type { ChatController } from "./controller.js";
import { compareAnswer, metrics, type Comparison } from "./compare.js";
import { modelText } from "./modelChoices.js";

type Column = { model: string; answer?: Comparison; error?: string; redaction?: { count: number; kinds: Record<string, number> } };
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Die getippte Frage je Chat-Fenster, damit Escape sie nicht löscht. */
const typed = new WeakMap<ChatController, string>();

export const CompareDialog = guarded("CompareDialog", CompareDialogContent);
function CompareDialogContent({ config, controller, close, settings }: {
  config: AiConfig; controller: ChatController; close(): void; settings(): void;
}) {
  const models = Array.from(new Map(config.models().filter(m => m.usable).map(m => [m.ref, m])).values());
  // Was je Aufruf kostet, ist nie vorausgewählt: Der Haken daran ist die Zustimmung.
  const billed = (m: ModelChoice) => modelText(config, m).api;
  const [picked, setPicked] = useState(() => models.filter(m => !billed(m)).slice(0, 2).map(m => m.ref));
  const [draft, setDraftState] = useState(() => typed.get(controller) ?? "");
  const setDraft = (text: string) => { typed.set(controller, text); setDraftState(text); };
  const [question, setQuestion] = useState("");
  const [columns, setColumns] = useState<Column[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const original = useRef(controller.getState().chatID);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const running = columns.some(c => !c.answer && !c.error);
  const selected = models.filter(m => picked.includes(m.ref));
  const ready = !!draft.trim() && selected.length >= 2;
  function stop() {
    active.current?.abort();
    setColumns(cs => cs.map(c => c.answer || c.error ? c : { ...c, error: "Stopped." }));
  }
  function send() {
    if (running || !ready) return;
    const prompt = draft.trim();
    const abort = new AbortController();
    active.current = abort;
    setError("");
    setQuestion(prompt);
    setColumns(selected.map(m => ({ model: m.ref })));
    for (const choice of selected) {
      const finish = (result: Column) => {
        if (!abort.signal.aborted) setColumns(cs => cs.map(c => c.model === choice.ref ? result : c));
      };
      void (async () => {
        const mask = await brainChatOf(controller)?.comparisonMask();
        abort.signal.throwIfAborted();
        const engine = await config.engine(choice, { policy: { mode: "plan" } });
        const answer = await compareAnswer(engine, choice.ref, mask ? mask.redact(prompt).text : prompt, abort.signal);
        if (mask) answer.text = mask.restore(answer.text);
        finish({ model: choice.ref, answer, ...(mask ? { redaction: mask.turnSummary() } : {}) });
      })().catch(e => finish({ model: choice.ref, error: message(e) }));
    }
  }
  async function choose({ redaction }: Column, answer: Comparison) {
    stop();
    setSaving(true);
    try {
      const id = await controller.acceptComparison(original.current, question, answer, redaction);
      config.resetSessions(id);
      config.setModel(answer.model);
      typed.delete(controller);
      close();
    } catch (e) { setSaving(false); setError(message(e)); }
  }
  return <BasedDialog open title="Compare models" width={880} form onClose={close} busy={saving} testID="compare-models">
    {models.length < 2 && !columns.length ? <>
      <p>{models.length ? "Only one model is available. Add another model to compare answers." : "Set up at least two models to compare answers."}</p>
      <BasedButton label="Chat settings" onClick={settings} />
    </> : columns.length ? <>
      <strong>{question}</strong>
      <div className="compare-answers">
        {columns.map(({ model, answer, error, ...rest }) => <section key={model} aria-label={model}>
          <h3 className="t-section"><ModelName model={model} /></h3>
          {answer ? <>
            <span className="t-meta">{metrics(answer)}</span>
            <AgentText text={answer.text} className="compare-answer" />
            <BasedButton label="Continue with this answer" ariaLabel={"Continue with " + model} disabled={saving} onClick={() => void choose({ model, ...rest }, answer)} />
          </> : <p role="status">{error || "Waiting for answer…"}</p>}
        </section>)}
      </div>
      {running ? <BasedButton label="Stop" onClick={stop} /> : <BasedButton label="Change prompt or models" variant="ghost" disabled={saving} onClick={() => setColumns([])} />}
      {error && <p role="alert">{error}</p>}
    </> : <>
      <p className="t-desc">Only this prompt goes to the selected models. Sensitive details are masked when privacy checks are enabled. Provider charges may apply. Choosing an answer adds it to this chat and selects that model for follow-ups.</p>
      {models.map(m => <BasedCheck key={m.ref} label={m.ref} {...(billed(m) ? { description: modelText(config, m).detail + ". Billed separately." } : {})} checked={picked.includes(m.ref)} onChange={on => setPicked(p => on ? [...p, m.ref] : p.filter(r => r !== m.ref))} />)}
      <BasedTextArea label="Comparison prompt" value={draft} onChange={setDraft} rows={4} />
      <BasedButton label="Send to models" disabled={!ready} onClick={send} />
    </>}
  </BasedDialog>;
}
