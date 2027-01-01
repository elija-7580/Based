// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createContext, useContext, useRef, useState } from "react";
import { BasedButton, BasedCheck, BasedField, BasedPicker } from "@based/ui/astryx";
import { pastedSecret } from "@based/brain/secrets";
import { copyText } from "../shell/copyText.js";
import { fieldError, sortedRows, type Field, type parseAnswerBlock } from "./answerBlockFormat.js";
import "./answer-block.css";

// Only the host knows the conversation and the persisted question identity.
// It must submit an ordinary message and confirm it before resolving.
export const AnswerReply = createContext<((code: string) => {
  draft?: string[][]; remember?: (values: string[][] | undefined) => void;
  key: string; suffix?: string; conversation: string; answered: boolean; send: (text: string) => Promise<boolean>;
} | undefined) | undefined>(undefined);

function Reply({ title, fields, target }: {
  title: string; fields: Field[]; target: ReturnType<NonNullable<React.ContextType<typeof AnswerReply>>>;
}) {
  const [values, setValues] = useState<string[][]>(() => target?.draft ?? fields.map(() => []));
  const [checked, setChecked] = useState(false);
  const [status, setStatus] = useState<"idle" | "busy" | "failed" | "copied" | "sent">("idle");
  const pending = useRef(false);
  const errors = fields.map((field, i) => fieldError(field, values[i]!));
  const text = [title, ...fields.map((field, i) => field.label + ": " + values[i]!.join(", ").trim())].join("\n") + (target?.suffix ?? "");
  const secret = target && pastedSecret(text);
  const busy = status === "busy";
  if (target?.answered || status === "sent") return <span role="status">Answered</span>;
  function change(index: number, next: string[]) {
    setStatus("idle");
    const updated = values.map((v, i) => i === index ? next : v);
    setValues(updated);
    target?.remember?.(pastedSecret(updated.flat().join("\n")) ? undefined : updated);
  }
  async function submit() {
    setChecked(true);
    if (pending.current || secret || errors.some(Boolean)) return;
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
    {fields.map(({ kind, label, options }, i) => {
      const selected = values[i]!, value = selected[0] ?? "";
      const error = checked && errors[i];
      return <div key={label} role="group" aria-label={label}>
        {kind === "single" ? <BasedPicker label={label} disabled={busy} value={value} defaultValue="" emptyLabel={label}
          options={options.map(id => ({ id, label: id }))} onChange={v => change(i, [v])} />
          : kind === "multiple" ? <><strong>{label}</strong>{options.map(option => <BasedCheck key={option} label={option}
            disabled={busy} checked={selected.includes(option)} onChange={on => change(i, on ? [...selected, option] : selected.filter(v => v !== option))} />)}</>
          : <BasedField label={label} value={value} required disabled={busy} autoComplete="off"
            {...(kind === "date" ? { hint: "YYYY-MM-DD" } : kind === "number" ? { inputMode: "decimal" } : {})}
            onChange={v => change(i, [v])} />}
        {error && <span role="alert">{error}</span>}
      </div>;
    })}
    {target && <strong>Reply to {target.conversation}</strong>}
    {secret && <span role="alert">Remove the key before sending.</span>}
    {!secret && !errors.some(Boolean) && <div className="answer-block-preview">{text}</div>}
    <BasedButton label={target ? "Send reply" : "Copy reply"} busy={busy} disabled={!!secret} onClick={() => void submit()} />
    {status === "copied" && <span role="status">Copied. Paste into your chat to send.</span>}
    {status === "failed" && <span role="alert">{target ? "Couldn’t send." : "Couldn’t copy."} Your answers are still here.</span>}
  </>;
}

function Comparison({ title, columns, rows }: { title: string; columns: string[]; rows: string[][] }) {
  const [sort, setSort] = useState({ column: -1, descending: false });
  const ordered = sort.column < 0 ? rows.map((cells, index) => ({ cells, index })) : sortedRows(rows, sort.column, sort.descending);
  return <div className="answer-block-scroll"><table aria-label={title}>
    <thead><tr>{columns.map((label, column) => <th key={label} scope="col"
      aria-sort={sort.column !== column ? "none" : sort.descending ? "descending" : "ascending"}>
      <BasedButton variant="ghost" ariaLabel={"Sort by " + label}
        label={label + (sort.column !== column ? "" : sort.descending ? " ↓" : " ↑")}
        onClick={() => setSort({ column, descending: sort.column === column && !sort.descending })} />
    </th>)}</tr></thead>
    <tbody>{ordered.map(({ cells, index }) => <tr key={index}>{cells.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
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
