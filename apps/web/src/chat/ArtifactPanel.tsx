// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { unifiedDiff } from "@based/brain";
import { blockCommands, escapeMarkdown } from "@based/core";
import { htmlPreviewDoc, htmlThemeAt } from "@based/editor";
import { BasedButton, BasedCheck, BasedIconButton, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { showMenu } from "@based/ui/native";
import { download } from "../components/ImportExport.js";
import { SharePanel } from "../components/Share.js";
import { Icon } from "../icons.js";
import { featureVisible } from "../shell/beta.js";
import { isGuest } from "../shell/guest.js";
import { copyText } from "../shell/copyText.js";
import { routeToHash, type Route, type History } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { artifactDraft, type Work } from "./artifactDraft.js";
import { artifactPage, createdPageID, fileType, formatLabel, requestCounts, type Artifact } from "./artifacts.js";
import { exportFileName } from "./commands.js";

export type Mode = "preview" | "source" | "edit" | "changes";
type Props = {
  items: Artifact[]; index: number; mode: Mode; setMode: (m: Mode) => void; client: StoreClient;
  scope: string; project: boolean; history: History | undefined; markdown: (text: string) => ReactNode;
  choose: (item: Artifact, mode?: Mode) => void; close: () => void; revise: ((item: Artifact, selection: string, instruction: string) => void) | undefined;
};

// The only host input is a fixed set of integers. Never post to a frame that may have navigated.
function Preview({ source, counts, fix }: { source: string; counts: string; fix: (() => void) | undefined }) {
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    const el = frame.current!;
    const init = counts ? "<script>window.basedCounts=Object.freeze(" + counts + ")</script>" : "";
    // One bit of telemetry from this instance. Never render messages as markup,
    // forward error details to a model, or dispatch commands from a preview.
    const receive = (e: MessageEvent) => {
      if (e.source === el.contentWindow && e.data === "based:artifact-error") setFailed(true);
    };
    setFailed(false);
    window.addEventListener("message", receive);
    const report = '<script>{const report=()=>parent.postMessage("based:artifact-error","*");' +
      'addEventListener("error",report,{once:true});addEventListener("unhandledrejection",report,{once:true})}</script>';
    el.srcdoc = htmlPreviewDoc(report + init + source, htmlThemeAt(el));
    return () => window.removeEventListener("message", receive);
  }, [source, counts]);
  return <>
    <iframe ref={frame} title="Artifact preview" sandbox="allow-scripts" referrerPolicy="no-referrer" />
    {failed && <div role="status" className="t-desc">The preview reported a script error.
      {fix && <BasedButton variant="ghost" label="Ask to fix" onClick={fix} />}
    </div>}
  </>;
}

function Changes({ before, after }: { before: string; after: string }) {
  const diff = useMemo(() => unifiedDiff(before, after), [before, after]);
  return <pre tabIndex={0} aria-label="Changes"><code>{diff || "No changes."}</code></pre>;
}

export function ArtifactPanel({ items, index, mode, setMode, client, scope, project, choose, close, revise, history, markdown }: Props) {
  const original = items[index]!;
  const panel = useRef<HTMLElement>(null);
  const store = useMemo(() => artifactDraft(scope, original), [scope, original]);
  const [work, setWork] = useState(store.read);
  const [position, setPosition] = useState(0);
  const [expanded, expand] = useState(false);
  const [phone, setPhone] = useState(false);
  const [generation, restart] = useState(0);
  const [live, setLive] = useState(false);
  const [menu, setMenu] = useState("");
  const [saving, setSaving] = useState(false);
  const [pages, setPages] = useState(new Map<string, string>());
  const [sharing, setSharing] = useState("");
  const [feedback, setFeedback] = useState<string>();
  const [status, setStatus] = useState("");
  const [temporary, setTemporary] = useState(false);
  const tasks = useSyncExternalStore(client.subscribe, client.getState).agents?.tasks;
  const counts = live && tasks ? JSON.stringify(requestCounts(tasks, project ? scope : undefined)) : "";
  const versions = [original.source, ...work.versions];
  const current = versions[position]!;
  const source = mode === "edit" ? work.draft ?? current : current;
  const item = { ...original, source };
  const label = formatLabel[item.format];
  const saved = pages.has(source);
  const pageID = pages.get(source);
  const related = items.slice(0, index).filter(a => a.format === item.format && a.title === item.title);
  const before = position ? versions[position - 1] : related.at(-1)?.source;
  const canLive = !isGuest() && item.format === "html" && source.includes("basedCounts");
  useLayoutEffect(() => { panel.current?.querySelector<HTMLElement>('[data-testid="artifact-close"]')?.focus(); }, []);
  const update = (next: Work) => {
    setWork(next);
    setTemporary(!store.write(next));
  };
  const change = (next: Mode) => {
    setStatus("");
    setFeedback(undefined);
    setLive(false);
    setMode(next);
  };
  const selectVersion = (i: number) => { setPosition(i); change("source"); };
  const commit = (value: string) => {
    if (!value.trim()) return;
    update({ versions: [...work.versions, value] });
    setPosition(versions.length);
    change("preview");
    setStatus("Save as a page to keep this version beyond this tab.");
  };
  const save = async (note?: string) => {
    if (saving || (note === undefined ? saved : !pageID || !note.trim())) return;
    setSaving(true);
    try {
      if (client.getState().status.state === "readonly") throw new Error("This workspace is read-only.");
      const result = note === undefined
        ? await client.chatTool("create_page", artifactPage(item))
        : await client.chatTool("append_markdown", { id: pageID!, markdown: "**Feedback** · " + escapeMarkdown(note.trim().replace(/\s+/g, " ")) });
      if (result.isError) throw new Error(result.text);
      if (note === undefined) {
        const id = createdPageID(result.text);
        setPages(old => new Map(old).set(source, id ?? ""));
        setStatus("Saved as a page in Private.");
      } else {
        setFeedback(undefined);
        setStatus("Feedback added to the saved page.");
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not save this page. Try again.");
    } finally { setSaving(false); }
  };
  const navigate = (route: Route) => {
    if (history) history.navigate(route);
    else { close(); window.location.hash = routeToHash(route); }
  };
  const ask = (instruction = "") => {
    expand(false);
    // Read selectionStart/End synchronously. A programmatic selection or a
    // focus change can precede React's onSelect on both WebKit and Chromium.
    const field = panel.current?.querySelector<HTMLTextAreaElement>(".artifact-edit textarea");
    const selection = field ? field.value.slice(field.selectionStart, field.selectionEnd) : "";
    revise?.(item, selection, instruction);
  };
  const exportSource = () => {
    const name = exportFileName(item.title).replace(/\.md$/, "") + "." + (item.format === "markdown" ? "md" : item.format);
    download({ name, mime: fileType[item.format], data: new TextEncoder().encode(source), summary: "" });
    setStatus("Downloaded source. Files opened outside Based run without its sandbox.");
  };
  const view = mode === "edit" ? "source" : mode;
  return <aside className="artifact-panel" data-expanded={expanded || undefined} ref={panel} aria-label="Chat artifacts" onKeyDown={e => {
    if (e.key !== "Escape" || e.defaultPrevented || sharing || menu) return;
    e.preventDefault(); e.stopPropagation();
    if (feedback !== undefined) setFeedback(undefined);
    else if (mode === "edit") change("source");
    else if (expanded) expand(false);
    else close();
  }}>
    <header>
      {items.length > 1 ? <BasedPicker label="Artifact" testID="artifact-picker" value={String(index)}
        options={items.map((a, i) => ({ id: String(i), label: `${i + 1} · ${a.title}` }))}
        onChange={id => choose(items[Number(id)]!)} /> : <strong className="t-label" title={item.title}>{item.title}</strong>}
      <BasedIconButton label="Version history" icon={<Icon name="history" />} menu={{ expanded: menu === "versions" }} onClick={at => {
        setMenu("versions");
        showMenu([...versions.map((_, i) => ({
          label: i ? "Version " + (i + 1) : "Original", hint: position === i ? "Current" : "View source", run: () => selectVersion(i),
        })).reverse(), ...related.map((a, i) => ({
          label: "Earlier answer " + (i + 1), hint: "View source", run: () => choose(a, "source"),
        })).reverse()], at, { label: "Version history", onClose: () => setMenu("") });
      }} />
      <BasedIconButton label={expanded ? "Show chat" : "Expand artifact"} icon={<Icon name={expanded ? "collapse" : "expand"} />}
        onClick={() => expand(!expanded)} />
      <BasedIconButton label="Close artifact" testID="artifact-close" icon={<Icon name="close" />} onClick={close} />
    </header>
    <section className="artifact-controls" aria-label="Artifact view">
      <BasedSwitcher label="View" value={view} onChange={id => change(id as Mode)}
        items={[{ id: "preview", label: "Preview" }, { id: "source", label: "Source" },
          ...(before === undefined ? [] : [{ id: "changes", label: "Changes" }])]} />
      <BasedIconButton label={work.draft === undefined ? "Edit source" : "Resume draft"} icon={<Icon name="edit" />} onClick={() => change("edit")} />
      <BasedIconButton label={"Copy " + label} icon={<Icon name="duplicate" />}
        onClick={() => void copyText(source).then(ok => setStatus(ok ? label + " copied." : "Could not copy. Select the source to copy it."))} />
      <BasedIconButton label="Artifact actions" icon={<Icon name="more" />} menu={{ expanded: menu === "actions" }} onClick={at => {
        setMenu("actions");
        showMenu([
          { label: "Download " + label, icon: "download", run: exportSource },
          { label: phone ? "Fit to panel" : "Phone width", icon: "width", run: () => setPhone(!phone) },
          { label: "Restart preview", icon: "sync", run: () => { restart(g => g + 1); change("preview"); } },
          ...(position < versions.length - 1 && work.draft === undefined ? [{ label: "Restore as new version", run: () => commit(current) }] : []),
          ...(revise ? item.format === "markdown" ? [
            { label: "Shorten with Based", run: () => ask("Make this more concise without losing key facts.") },
            { label: "Polish with Based", run: () => ask("Improve clarity and grammar while preserving the voice.") },
          ] : [
            { label: "Review with Based", run: () => ask("Check for errors and fix them. Keep the design and functionality.") },
            { label: "Improve accessibility", run: () => ask("Improve accessibility, contrast and responsiveness.") },
          ] : []),
          ...(pageID && mode !== "edit" ? [{ label: "Add feedback to page", run: () => setFeedback("") }] : []),
        ], at, { label: "Artifact actions", onClose: () => setMenu("") });
      }} />
    </section>
    {mode === "preview" ? <div className="artifact-preview" data-phone-width={phone || undefined}>
      {item.format === "markdown" ? <article className="chat-text">{markdown(source)}</article> :
        <Preview key={generation} source={source} counts={counts}
          fix={revise ? () => ask("Fix the script error in this preview. Keep the existing functionality.") : undefined} />}
    </div> : mode === "edit" ? <section className="artifact-edit">
      <BasedTextArea label={"Edit " + label} value={source} rows={14} autoFocus maxLength={blockCommands.HTML_FILE_MAX_CHARS}
        onChange={draft => update({ versions: work.versions, draft })} />
    </section> : mode === "changes" ? <Changes before={before ?? ""} after={source} /> :
      <pre tabIndex={0}><code>{source}</code></pre>}
    {mode === "preview" && canLive && tasks && <BasedCheck label={"Live " + (project ? "project" : "workspace") + " request counts"}
      checked={live} description="Share total, completed and awaiting review with this preview. Changes restart it." onChange={setLive} />}
    {work.draft !== undefined && mode !== "edit" && <BasedButton variant="ghost" label="Resume unsaved edit" onClick={() => change("edit")} />}
    {feedback !== undefined && pageID && <section>
      <BasedTextArea label="Feedback on the saved page" rows={2} maxLength={2000} value={feedback} onChange={setFeedback} />
      <p className="t-desc">Everyone with access to this page can read this note.</p>
      <BasedButton variant="ghost" label="Cancel" disabled={saving} onClick={() => setFeedback(undefined)} />
      <BasedButton label="Add feedback" disabled={!feedback.trim()} busy={saving} onClick={() => void save(feedback)} />
    </section>}
    <footer>
      {versions.length > 1 && <span className="t-desc">v{position + 1} / {versions.length}</span>}
      {revise && <BasedButton variant="ghost" label="Ask for changes" onClick={() => ask()} />}
      {mode === "edit" ? <>
        <BasedButton variant="ghost" label="Discard edit" onClick={() => { update({ versions: work.versions }); change("source"); }} />
        <BasedButton label="Save version" disabled={!source.trim() || source === current} onClick={() => commit(source)} />
      </> : pageID ? <>
        <BasedButton variant="secondary" label="Open page" onClick={() => navigate({ name: "page", id: pageID })} />
        {featureVisible("sharing") && <BasedButton label="Share" onClick={() => setSharing(pageID)} />}
      </> : <BasedButton label={saved ? "Saved" : "Save as page"} disabled={saved} busy={saving} onClick={() => void save()} />}
    </footer>
    {sharing && <SharePanel pageID={sharing} title={item.title} onNavigate={navigate} onClose={() => setSharing("")} />}
    {temporary && <p role="alert" className="t-desc">Tab storage unavailable. Download your work before leaving.</p>}
    {status && <p role="status" className="t-desc">{status}</p>}
  </aside>;
}
