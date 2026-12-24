// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArtifactPanel, type Mode } from "./ArtifactPanel.js";
import type { History } from "../shell/router.js";
import { BasedIconButton, BasedLinkRow } from "@based/ui/astryx";
import { showMenu } from "@based/ui/native";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { artifactID, formatLabel, revisionPrompt, splitArtifacts, type Artifact } from "./artifacts.js";
import { ArtifactThumb, hasStillView } from "./ArtifactThumb.js";
import { fillComposer } from "./ChatTools.js";
import "./artifacts.css";

type Selection = { item: Artifact; mode: Mode; scope: string };
type Shelf = {
  parts: Map<string, ReturnType<typeof splitArtifacts>>;
  items: Artifact[];
  open: (item: Artifact, mode: Mode, trigger?: HTMLElement) => void;
  panel: ReactNode;
};
const ShelfContext = createContext<Shelf | undefined>(undefined);

export function ArtifactDock() {
  return useContext(ShelfContext)?.panel ?? null;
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
  const parts = shelf?.parts.get(text);
  if (!parts || !shelf || (parts.length === 1 && typeof parts[0] === "string")) return render(text);
  return parts.map((part, i) => typeof part === "string"
    ? part.trim() && <section key={i}>{render(part)}</section>
    : <section key={i} className="artifact-link" aria-label={formatLabel[part.format] + " artifact"}>
      {part.format !== "markdown" && hasStillView(part.source) ? <ArtifactThumb item={part} onOpen={() => shelf.open(part, "preview")} /> : null}
      <BasedLinkRow icon={<Icon name="board" size={20} />} label={part.title} meta="Preview"
        testID="artifact-open" onClick={() => shelf.open(part, "preview")} />
      <BasedIconButton label={"View " + formatLabel[part.format] + " source"} icon={<Icon name="terminal" size={20} />} onClick={() => shelf.open(part, "source")} />
    </section>);
}

/** Scope the selection to the exact saved code. New answers cannot run in an already open frame. */
export function ArtifactWorkspace({ scope, sources, client, children, inputID, history, project, markdown }: {
  scope: string; sources: readonly string[]; client: StoreClient; children: ReactNode; inputID?: string | undefined;
  history?: History | undefined; project?: boolean; markdown: (text: string) => ReactNode;
}) {
  const [selected, select] = useState<Selection>();
  const trigger = useRef<HTMLElement | null>(null);
  // Streaming updates replace the transcript object. Reuse parses for unchanged text in this chat only.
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
    return { parts, items: [...unique.values()] };
  }, [sources]);
  useLayoutEffect(() => { previous.current = parts; }, [parts]);
  const index = selected?.scope === scope ? items.findIndex(a => a.format === selected.item.format && a.source === selected.item.source) : -1;
  useEffect(() => { if (index < 0 && selected) select(undefined); }, [index, selected]);
  const open = (item: Artifact, mode: Mode, at?: HTMLElement) => {
    trigger.current = at ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    select({ item, mode, scope });
  };
  const close = () => {
    select(undefined);
    const el = trigger.current;
    requestAnimationFrame(() => el?.focus({ preventScroll: true }));
  };
  const revise = inputID ? (item: Artifact, selection: string, instruction: string) => {
    const el = document.getElementById(inputID);
    if (!(el instanceof HTMLTextAreaElement)) return;
    // A draft (including whitespace or a slash command) always belongs to the user.
    if (!el.value) fillComposer(inputID, revisionPrompt(item, selection, !!project) + instruction);
    if (!el.getClientRects().length) select(undefined);
    requestAnimationFrame(() => el.focus());
  } : undefined;

  const panel = selected && index >= 0 && <ArtifactPanel key={JSON.stringify([scope, index])} scope={scope} project={!!project}
      history={history} markdown={markdown} items={items} index={index} client={client}
      mode={selected.mode} setMode={mode => select({ ...selected, mode })}
      choose={(item, mode) => select({ item, mode: mode ?? (selected.mode === "preview" ? "preview" : "source"), scope })} close={close} revise={revise} />;
  return <ShelfContext.Provider value={{ parts, items, open, panel }}>{children}</ShelfContext.Provider>;
}
