// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { htmlPreviewDoc } from "@based/editor";
import { BasedButton, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import "./previewNotes.css";

type Box = { x: number; y: number; w: number; h: number; width: number; height: number };
type Target = { type: "region"; box: Box } | { type: "text"; text: string; occurrence: number };
export interface PreviewNote { target: Target; instruction: string }
const MAX = 8;

/** Parse only the source provided with the answer, never the running preview or its connected data. */
export function textTargets(source: string): Target[] {
  const template = document.createElement("template");
  template.innerHTML = source;
  template.content.querySelectorAll("script,style,title,noscript,template,iframe,object").forEach(n => n.remove());
  const walk = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const seen = new Map<string, number>();
  const out: Target[] = [];
  for (let node = walk.nextNode(); node && out.length < 200; node = walk.nextNode()) {
    const text = node.textContent?.trim();
    if (!text || text.length > 300) continue;
    const occurrence = (seen.get(text) ?? 0) + 1;
    seen.set(text, occurrence);
    out.push({ type: "text", text, occurrence });
  }
  return out;
}

const labelFor = (target: Target) => target.type === "text"
  ? "“" + target.text + "” (" + target.occurrence + ")" : "Area at " + target.box.x + ", " + target.box.y;
export function notesPrompt(project: string, version: number, notes: readonly PreviewNote[]) {
  return "Apply the numbered changes to this exact HTML version. Region coordinates are CSS pixels from the top left of the static preview. " +
    "If a target is ambiguous, ask before editing.\n" + JSON.stringify({ project, version, changes: notes.map((n, i) => ({ number: i + 1, ...n })) });
}

export function PreviewNotes({ source, project, version, cancel, prepare }: {
  source: string; project: string; version: number; cancel: () => void; prepare: (message: string) => boolean;
}) {
  const [notes, setNotes] = useState<PreviewNote[]>([]);
  const [error, setError] = useState("");
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; width: number; height: number } | undefined>(undefined);
  const [draft, setDraft] = useState<Box>();
  const [ready, setReady] = useState(false);
  const texts = useMemo(() => textTargets(source), [source]);
  // Use a separate, scriptless rendition. No live values, persisted controls, links or screen capture.
  const doc = useMemo(() => htmlPreviewDoc(source + "<style>*{animation:none!important;transition:none!important;scroll-behavior:auto!important}</style>"), [source]);
  const invalidate = () => {
    drag.current = undefined;
    setDraft(undefined);
    setNotes(old => old.filter(n => n.target.type === "text"));
    setError("Preview changed. Mark the affected areas again.");
  };
  useLayoutEffect(() => {
    const el = area.current!;
    const observer = new ResizeObserver(() => {
      const start = drag.current;
      if ((start && (start.width !== el.clientWidth || start.height !== el.clientHeight)) || notes.some(n => n.target.type === "region" &&
        (n.target.box.width !== el.clientWidth || n.target.box.height !== el.clientHeight))) invalidate();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [notes]);
  const add = (target: Target) => {
    setError("");
    setNotes(old => old.length < MAX ? [...old, { target, instruction: "" }] : old);
  };
  const measure = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = drag.current, el = e.currentTarget;
    if (!start || start.id !== e.pointerId || start.width !== el.clientWidth || start.height !== el.clientHeight) return;
    const r = el.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(start.width, e.clientX - r.left)));
    const y = Math.round(Math.max(0, Math.min(start.height, e.clientY - r.top)));
    return { x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y), width: start.width, height: start.height };
  };
  const rect = (box: Box, n: number) => <span key={n} className="preview-mark" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>{n || ""}</span>;
  const submit = () => {
    const el = area.current;
    if (!el || !ready || drag.current || !notes.length || notes.some(n => !n.instruction.trim())) return;
    if (notes.some(n => n.target.type === "region" && (n.target.box.width !== el.clientWidth || n.target.box.height !== el.clientHeight))) return invalidate();
    if (!prepare(notesPrompt(project, version, notes))) setError("The message field is unavailable or already contains a draft. Your notes are still here.");
  };
  return <section className="preview-notes" aria-label="Mark changes">
    <p className="t-desc">Static HTML · v{version}. Drag to mark an area or choose text. Scripts and live data are off.</p>
    <div className="preview-canvas" ref={area} onPointerDown={e => {
      if (!ready || e.button !== 0 || !e.isPrimary || notes.length >= MAX || drag.current) return;
      const el = e.currentTarget, r = el.getBoundingClientRect();
      el.setPointerCapture(e.pointerId);
      drag.current = { id: e.pointerId, x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top), width: el.clientWidth, height: el.clientHeight };
    }} onPointerMove={e => { if (drag.current?.id === e.pointerId) setDraft(measure(e)); }}
      onPointerCancel={() => { drag.current = undefined; setDraft(undefined); }}
      onLostPointerCapture={() => { drag.current = undefined; setDraft(undefined); }}
      onPointerUp={e => {
        if (drag.current?.id !== e.pointerId) return;
        const box = measure(e);
        drag.current = undefined; setDraft(undefined);
        if (box && box.w >= 4 && box.h >= 4) add({ type: "region", box });
      }}>
      <iframe title="Static preview" sandbox="" inert tabIndex={-1} referrerPolicy="no-referrer" srcDoc={doc}
        onLoad={() => { if (ready) invalidate(); setReady(true); }} />
      {notes.map((n, i) => n.target.type === "region" && rect(n.target.box, i + 1))}
      {draft && rect(draft, 0)}
    </div>
    {texts.length > 0 && notes.length < MAX && <BasedPicker label="Mark text" value="" options={[{ id: "", label: "Choose text…" },
      ...texts.map((t, i) => ({ id: String(i), label: labelFor(t) }))]} onChange={id => { if (id && texts[Number(id)]) add(texts[Number(id)]!); }} />}
    {notes.map((n, i) => <section key={i} className="preview-note">
      <BasedTextArea rows={2} label={i + 1 + ". " + labelFor(n.target)} value={n.instruction} maxLength={500}
        placeholder="What should change?" onChange={instruction => setNotes(old => old.map((v, j) => i === j ? { ...v, instruction } : v))} />
      <BasedButton label="Remove" ariaLabel={"Remove note " + (i + 1)} variant="ghost" onClick={() => setNotes(old => old.filter((_, j) => j !== i))} />
    </section>)}
    {error && <p className="t-desc" role="status">{error}</p>}
    <footer><BasedButton label="Cancel" variant="ghost" onClick={cancel} />
      <BasedButton label="Add to draft" disabled={!ready || !notes.length || notes.some(n => !n.instruction.trim())} onClick={submit} /></footer>
  </section>;
}
