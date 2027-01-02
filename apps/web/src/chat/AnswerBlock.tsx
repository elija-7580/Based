// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BasedButton, BasedCheck, BasedField, BasedFieldGroup, BasedPicker } from "@based/ui/astryx";
import { pastedSecret } from "@based/brain/secrets";
import { copyText } from "../shell/copyText.js";
import { useRowMove } from "../shell/rowMove.js";
import { fieldError, sortedRows, type Field, type parseAnswerBlock } from "./answerBlockFormat.js";
import "./answer-block.css";

// Only the host knows the conversation and the persisted question identity.
// It must submit an ordinary message and confirm it before resolving.
export const AnswerReply = createContext<((code: string) => {
  draft?: string[][]; remember?: (values: string[][] | undefined) => void;
  key: string; suffix?: string; conversation: string; answered: boolean; send: (text: string) => Promise<boolean>;
} | undefined) | undefined>(undefined);

/**
 * The browser only scrolls for the focused control, and not at all while that is in view: its name or its message can
 * stay cut off. So the whole question comes into view. If it is taller than the chat, its name and first answer win.
 */
function leadTo(question: HTMLElement | null | undefined): void {
  question?.querySelector<HTMLElement>("input, button")?.focus();
  question?.scrollIntoView({ block: "nearest" });
  question?.querySelector(".astryx-field-label")?.scrollIntoView({ block: "nearest" });
}

function Reply({ title, fields, target }: {
  title: string; fields: Field[]; target: ReturnType<NonNullable<React.ContextType<typeof AnswerReply>>>;
}) {
  const [values, setValues] = useState<string[][]>(() => target?.draft ?? fields.map(() => []));
  /** The question the last "Send" led to. -1: not checked yet, so no question shows a mistake. */
  const [led, setLed] = useState(-1);
  const [status, setStatus] = useState<"idle" | "busy" | "failed" | "copied" | "sent">("idle");
  const pending = useRef(false);
  const questions = useRef<(HTMLDivElement | null)[]>([]);
  const note = useRef<HTMLSpanElement>(null);
  const held = useRef(false);
  const errors = fields.map((field, i) => fieldError(field, values[i]!));
  const text = [title, ...fields.map((field, i) => field.label + ": " + values[i]!.join(", ").trim())].join("\n") + (target?.suffix ?? "");
  const secret = target && pastedSecret(text);
  const busy = status === "busy";
  const answered = !!target?.answered || status === "sent";
  // Runs right before the form leaves the page, however long the confirmation took: was the reader still in it?
  const formRef = useCallback((form: HTMLDivElement | null) => {
    held.current = false;
    return () => { held.current = !!form?.contains(document.activeElement); };
  }, []);
  // "Answered" only takes over the focus the form had to the end. A reader who left it stays where they are.
  useLayoutEffect(() => {
    if (!answered || !held.current) return;
    held.current = false;
    note.current?.focus({ preventScroll: true });
  }, [answered]);
  function change(index: number, next: string[]) {
    setStatus("idle");
    const updated = values.map((v, i) => i === index ? next : v);
    setValues(updated);
    target?.remember?.(pastedSecret(updated.flat().join("\n")) ? undefined : updated);
  }
  async function submit() {
    if (pending.current || secret) return;
    const wrong = errors.findIndex(Boolean);
    if (wrong >= 0) {
      // The message has to stand at the field before the focus arrives there, so both are read together.
      flushSync(() => setLed(wrong));
      leadTo(questions.current[wrong]);
      return;
    }
    pending.current = true;
    setStatus("busy");
    try {
      const ok = await (target ? target.send(text) : copyText(text));
      if (ok) target?.remember?.(undefined);
      setStatus(ok ? target ? "sent" : "copied" : "failed");
    } catch { setStatus("failed"); }
    finally { pending.current = false; }
  }
  return <>
    {!answered && <div className="answer-block-form" ref={formRef}>
      {fields.map(({ kind, label, options }, i) => {
        const selected = values[i]!, value = selected[0] ?? "";
        const error = led >= 0 ? errors[i] : undefined;
        // Every kind takes the same three, so name, "Required" and mistake look and sound alike in one form.
        const shared = { label, required: true, disabled: busy, ...(error ? { error } : {}) };
        return <div key={label} ref={(el) => { questions.current[i] = el; }}>
          {kind === "single" ? <BasedFieldGroup {...shared}>
            <BasedPicker label={label} brief disabled={busy} value={value} defaultValue="" emptyLabel="Choose an option"
              options={options.map(id => ({ id, label: id }))} onChange={v => change(i, [v])} />
          </BasedFieldGroup>
            : kind === "multiple" ? <BasedFieldGroup {...shared}>{options.map(option => <BasedCheck key={option} label={option}
              disabled={busy} checked={selected.includes(option)} onChange={on => change(i, on ? [...selected, option] : selected.filter(v => v !== option))} />)}</BasedFieldGroup>
            : <BasedField {...shared} value={value} autoComplete="off"
              {...(kind === "date" ? { hint: "YYYY-MM-DD" } : kind === "number" ? { inputMode: "decimal" } : {})}
              onChange={v => change(i, [v])} />}
        </div>;
      })}
      {target && <strong>Reply to {target.conversation}</strong>}
      {secret && <span role="alert">Remove the key before sending.</span>}
      {!secret && !errors.some(Boolean) && <div className="answer-block-preview">{text}</div>}
      <BasedButton label={target ? "Send reply" : "Copy reply"} busy={busy} disabled={!!secret} onClick={() => void submit()} />
      {status === "failed" && <span role="alert">{target ? "Couldn’t send." : "Couldn’t copy."} Your answers are still here.</span>}
    </div>}
    {/* Always in the page: a live region that arrives together with its text is often not read out. */}
    <span ref={note} role="status" {...(answered ? { tabIndex: -1 } : {})}>
      {answered ? "Answered" : status === "copied" ? "Copied. Paste into your chat to send." : ""}
    </span>
  </>;
}

function Comparison({ title, columns, rows }: { title: string; columns: string[]; rows: string[][] }) {
  const [sort, setSort] = useState({ column: -1, descending: false });
  const { rows: body, beforeMove } = useRowMove<HTMLTableSectionElement>();
  const ordered = sort.column < 0 ? rows.map((cells, index) => ({ cells, index })) : sortedRows(rows, sort.column, sort.descending);
  return <div className="answer-block-scroll"><table aria-label={title}>
    <thead><tr>{columns.map((label, column) => <th key={label} scope="col"
      aria-sort={sort.column !== column ? "none" : sort.descending ? "descending" : "ascending"}>
      <BasedButton variant="ghost" ariaLabel={"Sort by " + label} label={label}
        onClick={() => { beforeMove(); setSort({ column, descending: sort.column === column && !sort.descending }); }} />
      {/* Keeps its room while hidden, so no column moves sideways when the sorting changes. */}
      <span aria-hidden="true" className="answer-block-sort">{sort.column === column && sort.descending ? "↓" : "↑"}</span>
    </th>)}</tr></thead>
    <tbody ref={body}>{ordered.map(({ cells, index }) => <tr key={index}>{cells.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
  </table></div>;
}

export function AnswerBlock({ block, code }: { block: NonNullable<ReturnType<typeof parseAnswerBlock>>; code: string }) {
  const bind = useContext(AnswerReply);
  const target = block.kind === "form" ? bind?.(code) : undefined;
  const max = block.kind === "bars" ? Math.max(...block.values.map(v => v.value)) || 1 : 1;
  return <section className="answer-block" aria-label={block.title}>
    <strong>{block.title}</strong>
    <span className="answer-note">Source · {block.source}</span>
    {block.kind === "table" ? <Comparison key={code} {...block} /> : block.kind === "form"
      ? <Reply key={target?.key ?? code} title={block.title} fields={block.fields} target={target} />
      : block.values.map(({ label, value }, i) => <div key={i}>{label} · <strong>{value} {block.unit}</strong>
        {block.kind === "bars" && <span aria-hidden="true" className="answer-block-bar" style={{ width: 100 * (value / max) + "%" }} />}
      </div>)}
  </section>;
}
