// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArtifactPanel, type Mode } from "./ArtifactPanel.js";
import type { History } from "../shell/router.js";
import { BasedIconButton } from "@based/ui/astryx";
import { showMenu } from "@based/ui/native";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { artifactID, revisionPrompt, splitArtifacts, type Artifact } from "./artifacts.js";
import { AnswerGraphic } from "./AnswerParts.js";
import { fillComposer } from "./ChatTools.js";
import "./artifacts.css";

type Selection = { item: Artifact; mode: Mode; scope: string };
type Shelf = {
  register: (text: string) => () => void;
  parts: Map<string, ReturnType<typeof splitArtifacts>>;
  items: Artifact[];
  open: (item: Artifact, mode: Mode, trigger?: HTMLElement) => void;
};
const ShelfContext = createContext<Shelf | undefined>(undefined);
/** Eigener Kontext: das Fenster daneben ist bei jedem Zeichnen neu, die Antworten hängen nur am Regal. */
const PanelContext = createContext<ReactNode>(null);
/** Die Artefakte dieses Gesprächs, für die iPhone-App (mobile/NativeChat.tsx). */
export const useShelf = () => useContext(ShelfContext);
/** Ein Artefakt steht offen (das Fenster daneben ist da). */
export const useShelfOpen = () => !!useContext(PanelContext);

export function ArtifactDock() {
  return useContext(PanelContext) ?? null;
}

export function ArtifactMenu() {
  const shelf = useContext(ShelfContext);
  const [expanded, setExpanded] = useState(false);
  if (!shelf?.items.length) return null;
  return <BasedIconButton label="Artifacts" icon={<Icon name="board" />} menu={{ expanded }} onClick={at => {
    setExpanded(true);
    showMenu(shelf.items.map((item, i) => ({
      label: `${i + 1} · ${item.title}`, icon: "terminal", hint: "View source",
      run: () => shelf.open(item, "source", at),
    })), at, { label: "Artifacts", onClose: () => setExpanded(false) });
  }} />;
}

/** Parse the original answer, before citations and internal links are rewritten. */
export function ArtifactText({ text, render }: { text: string; render: (s: string) => ReactNode }) {
  const shelf = useContext(ShelfContext);
  // Main loads transcripts per turn, outside the list of pre-indexed chat sources.
  const register = shelf?.register;
  useEffect(() => {
    if (register && /based_v1/i.test(text)) return register(text);
  }, [register, text]);
  const parts = shelf?.parts.get(text);
  if (!parts || !shelf || (parts.length === 1 && typeof parts[0] === "string")) return render(text);
  return parts.map((part, i) => typeof part === "string"
    ? part.trim() && <section key={i}>{render(part)}</section>
    : <AnswerGraphic key={i} item={part} open={mode => shelf.open(part, mode)} />);
}

/** Scope the selection to the exact saved code. New answers cannot run in an already open frame. */
export function ArtifactWorkspace({ scope, sources, client, children, inputID, history, project, markdown }: {
  scope: string; sources: readonly string[]; client: StoreClient; children: ReactNode; inputID?: string | undefined;
  history?: History | undefined; project?: boolean; markdown: (text: string) => ReactNode;
}) {
  const [selected, select] = useState<Selection>();
  const trigger = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState<Map<symbol, { scope: string; text: string; pieces: ReturnType<typeof splitArtifacts> }>>(() => new Map());
  const register = useCallback((text: string) => {
    const pieces = splitArtifacts(text, true);
    if (!pieces.some(p => typeof p !== "string")) return () => undefined;
    const id = Symbol();
    setVisible(current => new Map(current).set(id, { scope, text, pieces }));
    return () => setVisible(current => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, [scope]);
  // Only fully indexed sources can be reused outside the per-turn comparison list.
  const previous = useRef<Shelf["parts"]>(new Map());
  const { parts, items } = useMemo(() => {
    const parts: Shelf["parts"] = new Map();
    const unique = new Map<string, Artifact>();
    for (const text of sources) {
      if (parts.has(text)) continue;
      const pieces = previous.current.get(text) ?? splitArtifacts(text);
      parts.set(text, pieces);
      for (const p of pieces) if (typeof p !== "string") unique.set(artifactID(p), p);
    }
    for (const { text, pieces, scope: owner } of visible.values()) {
      if (owner !== scope || parts.has(text)) continue;
      parts.set(text, pieces);
      for (const p of pieces) if (typeof p !== "string") unique.set(artifactID(p), p);
    }
    return { parts, items: [...unique.values()] };
  }, [sources, visible, scope]);
  useLayoutEffect(() => { previous.current = new Map(sources.map(text => [text, parts.get(text)!])); }, [parts, sources]);
  const index = selected?.scope === scope ? items.findIndex(a => a.format === selected.item.format && a.source === selected.item.source) : -1;
  useEffect(() => { if (index < 0 && selected) select(undefined); }, [index, selected]);
  const shelf = useMemo<Shelf>(() => ({ parts, items, register, open: (item, mode, at) => {
    trigger.current = at ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    select({ item, mode, scope });
  } }), [parts, items, scope, register]);
  const close = () => {
    select(undefined);
    const el = trigger.current;
    requestAnimationFrame(() => el?.focus({ preventScroll: true }));
  };
  const revise = inputID ? (item: Artifact, selection: string, instruction: string) => {
    const el = document.getElementById(inputID);
    if (!(el instanceof HTMLTextAreaElement) || el.disabled || el.readOnly) return false;
    // A draft (including whitespace or a slash command) always belongs to the user.
    const free = !el.value;
    if (free) fillComposer(inputID, revisionPrompt(item, selection, !!project) + instruction);
    if (free && !el.getClientRects().length) select(undefined);
    requestAnimationFrame(() => el.focus());
    return free;
  } : undefined;

  const panel = selected && index >= 0 && <ArtifactPanel key={JSON.stringify([scope, index])} scope={scope} project={!!project}
      history={history} markdown={markdown} items={items} index={index} client={client}
      mode={selected.mode} setMode={mode => select({ ...selected, mode })}
      choose={(item, mode) => select({ item, mode: mode ?? (selected.mode === "preview" ? "preview" : "source"), scope })} close={close} revise={revise} />;
  return <ShelfContext.Provider value={shelf}><PanelContext.Provider value={panel}>{children}</PanelContext.Provider></ShelfContext.Provider>;
}
