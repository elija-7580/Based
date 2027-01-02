// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { StoredChatEvent } from "@based/brain";
import { ProgressCircle } from "@based/ui";
import { BasedPopover, BasedIconButton } from "@based/ui/astryx";
import { useSyncExternalStore } from "react";
import { objectSearch, pageDirectory } from "../editorSlot.js";
import { linkOf, routeOfObject } from "../shell/objects.js";
import { routeToHash } from "../shell/router.js";
import "./answer-block.css";
import { contextHistory, contextReading } from "./contextReading.js";

/** Ab hier wird es eng: Dann lohnt sich /compact oder ein neuer Chat. */
const CROWDED = 0.5;

export function ContextRing({ events, selected, recorded }: { events: readonly StoredChatEvent[]; selected?: string | undefined; recorded?: string | undefined }) {
  const reading = contextReading(events, selected, recorded);
  // Darunter gibt es nichts zu tun; die Zahl steht in „More“ (ChatView).
  if (!reading || reading.part <= CROWDED) return null;
  return <BasedPopover label={reading.label} align="end" width={304}
    trigger={<BasedIconButton label={reading.label} tooltip={reading.label + " · " + reading.detail} testID="chat-context-usage"
      icon={<ProgressCircle part={reading.part} size={16} />} />}>
    <ContextDetails events={events} label={reading.label} detail={reading.detail} />
  </BasedPopover>;
}

const number = (v: number) => v.toLocaleString("en-US");

const idle = () => () => undefined;

// Only current directory entries. Never display historical labels or prompt text.
function ContextSource({ source }: { source: string }) {
  const ref = { type: source.startsWith("page:") ? "page" as const : "project" as const, id: source.slice(source.indexOf(":") + 1) };
  const pages = ref.type === "page" ? pageDirectory() : undefined;
  const projects = ref.type === "project" ? objectSearch() : undefined;
  const page = useSyncExternalStore(pages?.subscribe ?? idle, () => pages?.get(ref.id));
  const project = useSyncExternalStore(projects?.subscribe ?? idle, () => projects?.get(linkOf(ref)));
  const title = page && !page.missing && !page.trashed ? page.title : project?.title;
  const route = routeOfObject(ref);
  return title && route ? <a className="answer-link" href={"#" + routeToHash(route)}>{title}</a> : null;
}

export function ContextDetails({ events, label, detail }: { events: readonly StoredChatEvent[]; label: string; detail: string }) {
  const { breakdown, documents, cacheRead, cacheWrite, sources, at, changes, values, size, remaining, messages, tools, pictures, summarized, call } = contextHistory(events);
  const delta = values.length > 1 ? values.at(-1)! - values.at(-2)! : undefined;
  return <section className="chat-usage" data-testid="chat-usage-details">
    <strong>{label}</strong>
    <p className="t-desc">{detail}</p>
    {at !== undefined && <time className="t-meta" dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString("en-US")}</time>}
    <p>{number(remaining)} tokens left</p>
    {delta !== undefined && <>
      <span className="chat-usage-history" role="img" aria-label={"Tokens used, oldest first: " + values.map(number).join(", ")}>
        {values.map((v, i) => <span key={i} title={number(v)} style={{ height: Math.min(100, 100 * v / size) + "%" }} />)}
      </span>
      <p className="t-meta">{delta > 0 ? "+" : ""}{number(delta)} tokens since previous reading</p>
    </>}
    {call && <p className="t-desc">Last call · {number(call.input)} in · {number(call.output)} out</p>}
    {cacheRead !== undefined && <p className="t-desc">Cache read · {number(cacheRead)} tokens</p>}
    {cacheWrite !== undefined && <p className="t-desc">Cache write · {number(cacheWrite)} tokens</p>}
    {changes.length > 0 && <>
      <strong>Token change by turn</strong>
      <dl>{changes.map((change) => <div key={change.message}><dt>Message {change.message}</dt>
        <dd>{change.delta > 0 ? "+" : ""}{number(change.delta)}</dd></div>)}</dl>
    </>}
    {!!(messages || pictures || tools || summarized || breakdown.length) && <>
      <strong>Transcript activity</strong>
      {sources.map(source => <ContextSource key={source} source={source} />)}
      <dl>{[["Your messages", messages], ["Documents", documents], ["Pictures", pictures], ["Tool results", tools], ["Summarized turns", summarized]].map(([name, value]) =>
        value ? <div key={name}><dt>{name}</dt><dd>{value}</dd></div> : null)}</dl>
      {breakdown.length > 0 && <>
        <strong>Transcript text by source</strong>
        <dl className="context-source-sizes">{breakdown.map(({ label, length, part }) => <div key={label}>
          <dt>{label}<span aria-hidden="true" className="answer-block-bar" style={{ width: part * 100 + "%" }} /></dt>
          <dd>{number(length)} {length === 1 ? "character" : "characters"}</dd>
        </div>)}</dl>
        <p className="t-meta">Not measured: instructions, project knowledge and tool definitions.</p>
      </>}
    </>}
  </section>;
}
