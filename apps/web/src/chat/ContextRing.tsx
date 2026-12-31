// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { StoredChatEvent } from "@based/brain";
import { ProgressCircle } from "@based/ui";
import { BasedPopover, BasedIconButton } from "@based/ui/astryx";
import { contextHistory, contextReading } from "./contextReading.js";

export function ContextRing({ events, selected, recorded }: { events: readonly StoredChatEvent[]; selected?: string | undefined; recorded?: string | undefined }) {
  const reading = contextReading(events, selected, recorded);
  if (!reading) return null;
  return <BasedPopover label={reading.label} align="end" width={304}
    trigger={<BasedIconButton label={reading.label} tooltip={reading.label + " · " + reading.detail} testID="chat-context-usage"
      icon={<ProgressCircle part={reading.part} size={16} />} />}>
    <ContextDetails events={events} label={reading.label} detail={reading.detail} />
  </BasedPopover>;
}

const number = (v: number) => v.toLocaleString("en-US");

export function ContextDetails({ events, label, detail }: { events: readonly StoredChatEvent[]; label: string; detail: string }) {
  const { values, size, remaining, messages, tools, pictures, summarized, call } = contextHistory(events);
  const delta = values.length > 1 ? values.at(-1)! - values.at(-2)! : undefined;
  return <section className="chat-usage" data-testid="chat-usage-details">
    <strong>{label}</strong>
    <p className="t-desc">{detail}</p>
    <p>{number(remaining)} tokens left</p>
    {delta !== undefined && <>
      <span className="chat-usage-history" role="img" aria-label={"Tokens used, oldest first: " + values.map(number).join(", ")}>
        {values.map((v, i) => <span key={i} title={number(v)} style={{ height: Math.min(100, 100 * v / size) + "%" }} />)}
      </span>
      <p className="t-meta">{delta > 0 ? "+" : ""}{number(delta)} tokens since previous reading</p>
    </>}
    {call && <p className="t-desc">Last call · {number(call.input)} in · {number(call.output)} out</p>}
    <strong>Transcript activity</strong>
    <dl>{[["Your messages", messages], ["Pictures", pictures], ["Tool results", tools], ["Summarized turns", summarized]].map(([name, value]) =>
      value ? <div key={name}><dt>{name}</dt><dd>{value}</dd></div> : null)}</dl>
    <p className="t-meta">Token counts by source are unavailable.</p>
  </section>;
}
