// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Schritt „context“: was andere Assistenten über einen wissen, dazu alte Chats und Notizen. Kein Anbieter gibt seine
// Memories über eine Schnittstelle heraus; deshalb fragt man den alten Assistenten selbst und fügt seine Antwort hier
// ein. Gelesen wird sie ohne Modell (brain memory/importText.ts), gespeichert erst, was man geprüft hat.
import { MEMORY_IMPORT_QUESTION, parseMemoryImport, type ImportedFact } from "@based/brain";
import { BasedButton, BasedShowMore, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState } from "react";
import { BrainClient } from "../../brain/client.js";
import { Icon, type IconName } from "../../icons.js";
import { copyText } from "../../shell/copyText.js";
import { workspaceKey } from "../../shell/localWorkspace.js";
import { firstRun } from "../../shell/firstRun.js";
import type { SetupProps } from "../AiSetup.js";
import { SetupFrame, SetupRow } from "./SetupFrame.js";

/** Die eingefügte Antwort übersteht ein Neuladen, aber nicht das Schließen des Fensters. */
const KEY = workspaceKey("based.welcome.answer");
const draft = {
  get: () => { try { return sessionStorage.getItem(KEY) ?? ""; } catch { return ""; } },
  set: (v: string) => { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch { /* nur für diesen Schritt */ } },
};
const things = (n: number) => (n === 1 ? "1 thing" : `${n} things`);
const memories = (n: number) => (n === 1 ? "1 memory" : `${n} memories`);
const icon = (name: IconName) => <Icon name={name} size={20} />;

export function ContextStep({ client, steps, next, back, skip, onImport }: SetupProps) {
  const brain = useMemo(() => new BrainClient(client), [client]);
  const [known, setKnown] = useState<{ title: string; body: string }[]>([]);
  const [answer, setAnswer] = useState(draft.get);
  /** Aus dieser Antwort schon durchgesehen, gespeichert oder weggelassen: Danach folgt der Rest. */
  const [done, setDone] = useState<readonly string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  /** Von der Vorgabe abgewichen: Gewöhnliches weggelassen, Privates behalten. */
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<boolean>();
  const [saved, setSaved] = useState<{ count: number; from: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { void brain.memories().then((m) => setKnown(m), () => undefined); }, [brain, saved]);

  const found = useMemo(() => parseMemoryImport(answer, [...known, ...done.map((fact) => ({ title: fact, body: "" }))]), [answer, known, done]);
  const from = found.from ?? "Another assistant";
  const kept = (f: ImportedFact) => f.sensitive === flipped.has(f.fact);
  const keep = found.facts.filter(kept);
  const plain = found.facts.filter((f) => !f.sensitive), hidden = found.facts.filter((f) => f.sensitive);
  const flip = (fact: string) => setFlipped((s) => { const n = new Set(s); if (!n.delete(fact)) n.add(fact); return n; });
  const latest = useRef(answer);
  // Was man weggelassen oder behalten hat, gilt weiter, wenn man nur eine andere Zeile berichtigt (Astra, E14-013).
  const write = (text: string) => { latest.current = text; setAnswer(text); draft.set(text); setDone([]); setSaved(undefined); };

  const copyQuestion = async () => setCopied(await copyText(MEMORY_IMPORT_QUESTION));
  const save = async () => {
    if (busy) return;
    const sent = answer;
    setBusy(true);
    setError(undefined);
    try {
      const count = await brain.importMemories(keep.map(({ fact, kind }) => ({ fact, kind })), from);
      if (found.left) { setDone([...done, ...found.facts.map((f) => f.fact)]); setFlipped(new Set()); }
      // Nur die gespeicherte Antwort leeren, nie eine, die inzwischen dasteht (Astra, E14-001).
      else if (latest.current === sent) { write(""); setFlipped(new Set()); }
      setSaved({ count, from });
      setReviewing(false);
      setOpen(false);
      setCopied(undefined);
    } catch { setError("Couldn’t save the memories. Your list is still here, try again."); }
    finally { setBusy(false); }
  };
  const drop = () => { draft.set(""); if (firstRun.get()) next(); };

  const fact = (f: ImportedFact) => {
    const on = kept(f);
    return <SetupRow key={f.fact} mark={icon(on ? "check" : "close")} title={f.fact} text={on ? `${f.kind} · from ${from}` : "Left out"}
      aside={<BasedButton label={on ? "Leave out" : "Keep"} ariaLabel={`${on ? "Leave out" : "Keep"}: ${f.fact}`} variant="ghost" disabled={busy} onClick={() => flip(f.fact)} />} />;
  };

  const lead = [
    found.incomplete ? "The answer is incomplete. These are the entries that came through whole." : "",
    found.left ? `These are the first ${found.facts.length} of ${found.facts.length + found.left}. The rest follows after you save.` : "",
    "Keep what is right. Nothing is saved before you say so.",
  ].filter(Boolean).join(" ");
  if (reviewing && found.facts.length) return (
    <SetupFrame step="context" steps={steps} title={`${things(found.facts.length)} about you`} lead={lead}
      busy={busy} back={() => setReviewing(false)} leave={{ label: "Not now", onClick: drop, disabled: busy }}
      next={{ label: keep.length ? `Save ${memories(keep.length)}` : "Save", onClick: () => void save(), busy, disabled: !keep.length }}>
      <BasedShowMore items={plain} limit={6} noun="memories">{(shown) => <ul className="tour-points" data-testid="setup-facts">{shown.map(fact)}</ul>}</BasedShowMore>
      {hidden.length ? <ul className="tour-points" data-testid="setup-private">
        <SetupRow mark={icon("lock")} title={hidden.length === 1 ? "1 private detail" : `${hidden.length} private details`} text="Health, money and similar things stay out until you decide."
          aside={<BasedButton label={open ? "Hide" : "Look at it"} variant="secondary" onClick={() => setOpen(!open)} />} />
        {open ? hidden.map(fact) : null}
      </ul> : null}
      {error ? <p className="chat-error t-desc" role="alert">{error}</p> : null}
    </SetupFrame>
  );

  const ready = found.facts.length > 0, more = found.facts.length + (found.left ?? 0);
  return (
    <SetupFrame step="context" steps={steps} title="Bring what they know" lead="Your old assistants know you. Take that along, so nobody starts from zero."
      back={back} leave={{ label: "Skip", onClick: skip }} {...(ready ? {} : { forward: next })}
      next={ready ? { label: `Look at ${things(found.facts.length)}`, onClick: () => setReviewing(true) } : { label: "Continue", onClick: next }}>
      <ul className="tour-points">
        <SetupRow testID="setup-memories" mark={icon("agent")} title="Memories from ChatGPT, Claude or Gemini"
          text={saved ? `Saved ${memories(saved.count)} from ${saved.from}. ${ready ? `${more} more to look at.` : "Ask the next assistant if you have one."}` : "Copy our question, ask your old assistant, then paste its answer here."}
          aside={<BasedButton label={copied ? "Copied" : "Copy question"} variant="secondary" onClick={() => void copyQuestion()} />}>
          <BasedTextArea label="Answer" value={answer} onChange={write} rows={3} placeholder="Paste the answer here"
            {...(answer.trim() && !ready ? { error: known.length && parseMemoryImport(answer).facts.length ? "Based already knows all of this." : found.incomplete ? "This answer is incomplete. Copy all of it, or ask again with our question." : "There is no list in this answer. Ask again with our question." } : {})} />
          {copied === false ? <p className="t-desc">Your browser didn’t allow copying. Select this text instead: <span className="ai-command">{MEMORY_IMPORT_QUESTION}</span></p> : null}
        </SetupRow>
        <SetupRow mark={icon("chat")} title="Old chats" text="The export file from ChatGPT or Claude. Each chat becomes a page you can search." aside={<BasedButton label="Choose file" variant="secondary" onClick={onImport} />} />
        <SetupRow mark={icon("page")} title="Notion and other notes" text="Pages, databases and relations." aside={<BasedButton label="Import" ariaLabel="Import notes" variant="secondary" onClick={onImport} />} />
      </ul>
    </SetupFrame>
  );
}
