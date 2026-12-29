// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { unifiedDiff } from "@based/brain";
import { blockCommands, escapeMarkdown } from "@based/core";
import { ArtifactPreview, type PreviewMemory } from "./ArtifactPreview.js";
import { PreviewNotes } from "./PreviewNotes.js";
import { ArtifactData } from "./ArtifactData.js";
import { artifactKey, readArtifact, writeArtifact } from "./artifactStorage.js";
import { PageDiscussion } from "../components/PageDiscussion.js";
import { BasedButton, BasedCheck, BasedIconButton, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { showMenu } from "@based/ui/native";
import { download } from "../shell/download.js";
import { SharePanel } from "../components/Share.js";
import { Icon } from "../icons.js";
import { NativeArtifactBar, type ArtifactChoice } from "../mobile/NativeArtifactBar.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { featureVisible } from "../shell/beta.js";
import { isGuest } from "../shell/guest.js";
import { copyText } from "../shell/copyText.js";
import { composerDraft } from "../shell/composerDraft.js";
import { routeToHash, type Route, type History } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { artifactDraft, type Work } from "./artifactDraft.js";
import { artifactPage, createdPageID, fileType, formatLabel, requestCounts, type Artifact } from "./artifacts.js";
import { exportFileName } from "./commands.js";

export type Mode = "preview" | "source" | "edit" | "changes";
/** Die Rückmeldung zu einer Seite, bis sie dort steht: Sie überlebt das Schließen und den Wechsel zu einem anderen Artefakt. */
const feedbackDraft = (page: string) => composerDraft(JSON.stringify(["artifact-feedback", page]));
/** Seiten, die gerade angelegt werden, je Fassung. Wer das Panel inzwischen schließt und wieder öffnet, legt keine zweite an. */
const making = new Map<string, Promise<unknown>>();

type Props = {
  items: Artifact[]; index: number; mode: Mode; setMode: (m: Mode) => void; client: StoreClient;
  scope: string; project: boolean; history: History | undefined; markdown: (text: string) => ReactNode;
  choose: (item: Artifact, mode?: Mode) => void; close: () => void; /** `false`: Im Eingabefeld steht schon etwas, das bleibt. */ revise: ((item: Artifact, selection: string, instruction: string) => boolean) | undefined;
};

function Changes({ before, after }: { before: string; after: string }) {
  const diff = useMemo(() => unifiedDiff(before, after), [before, after]);
  return <pre tabIndex={0} aria-label="Changes"><code>{diff || "No changes."}</code></pre>;
}

export function ArtifactPanel({ items, index, mode, setMode, client, scope, project, choose, close, revise, history, markdown }: Props) {
  const original = items[index]!;
  const panel = useRef<HTMLElement>(null);
  const store = useMemo(() => artifactDraft(scope, original), [scope, original]);
  const [work, setWork] = useState(store.read);
  // Wer weitergearbeitet hat, kommt bei seiner letzten Fassung wieder an, nicht beim Original.
  const [position, setPosition] = useState(() => work.versions.length);
  const [marking, mark] = useState(false);
  const [expanded, expand] = useState(false);
  const [phone, setPhone] = useState(false);
  const [generation, restart] = useState(0);
  const [live, setLive] = useState(false);
  const [connected, setConnected] = useState(false);
  const [identity, setIdentity] = useState<{ source: string; key?: string }>();
  const [menu, setMenu] = useState("");
  const [saving, setSaving] = useState(false);
  const [pages, setPages] = useState(new Map<string, string>());
  const [talkPlace, setTalkPlace] = useState<HTMLElement | null>(null);
  const [sharing, setSharing] = useState("");
  const [note, setNote] = useState<{ page: string; text: string }>();
  /** Escape hat bei getippter Rückmeldung einmal gefragt; das nächste verwirft. */
  const [asked, setAsked] = useState(false);
  /** Der eben verworfene Entwurf, bis etwas Neues entsteht. */
  const [discarded, setDiscarded] = useState<Pick<Work, "draft" | "base">>();
  /** Für welche Quelle nachgesehen ist, ob es ihre Seite schon gibt. */
  const [lookedUp, setLookedUp] = useState<string>();
  const [status, setStatus] = useState("");
  const [memory, setMemory] = useState<PreviewMemory>();
  const [temporary, setTemporary] = useState(false);
  const tasks = useSyncExternalStore(client.subscribe, client.getState).agents?.tasks;
  const counts = live && tasks ? JSON.stringify(requestCounts(tasks, project ? scope : undefined)) : "";
  const versions = [original.source, ...work.versions];
  const current = versions[position]!;
  const source = mode === "edit" ? work.draft ?? current : current;
  const item = { ...original, source };
  const label = formatLabel[item.format];
  const key = identity?.source === current ? identity.key : undefined;
  useLayoutEffect(() => {
    let active = true;
    const load = async () => {
      const id = scope && await artifactKey((project ? "project:" : "chat:") + scope, { ...original, source: current });
      if (!active) return;
      setIdentity({ source: current, key: id || undefined });
      if (!id) return;
      const running = making.get(id);
      if (running) {
        setSaving(true);
        await running.catch(() => undefined);
        setSaving(false);
        if (!active) return;
      }
      const savedID = await readArtifact(id + ":page");
      if (savedID && active && createdPageID("(id: " + savedID + ")") === savedID) {
        const info = await client.pageInfo([savedID]);
        const there = info[savedID]?.kind === "page" && !info[savedID]?.trashed;
        if (active) setPages(old => {
          const next = new Map(old);
          if (there) next.set(current, savedID); else if (next.get(current) === savedID) next.delete(current);
          return next;
        });
      }
    };
    void load().catch(() => {
      if (active) { setIdentity({ source: current }); setStatus("Device storage unavailable."); }
    }).finally(() => { if (active) setLookedUp(current); });
    return () => { active = false; };
  }, [original, current, scope, project, client]);
  const saved = pages.has(source);
  const pageID = pages.get(source);
  // Eine angefangene Rückmeldung gehört zu ihrer Seite und bleibt beim Umschalten der Ansicht stehen.
  const feedback = note && note.page === pageID ? note.text : undefined;
  const setFeedback = (text: string | undefined) => { setAsked(false); if (pageID) feedbackDraft(pageID).write(text ?? ""); setNote(text === undefined || !pageID ? undefined : { page: pageID, text }); };
  useEffect(() => {
    const text = pageID && feedbackDraft(pageID).read();
    if (text) setNote(now => now?.page === pageID ? now : { page: pageID, text });
  }, [pageID]);
  const related = items.slice(0, index).filter(a => a.format === item.format && a.title === item.title);
  const before = position ? versions[work.bases?.[position - 1] ?? position - 1] : related.at(-1)?.source;
  const canLive = !isGuest() && item.format === "html" && source.includes("basedCounts");
  useLayoutEffect(() => { panel.current?.querySelector<HTMLElement>('[data-testid="artifact-close"]')?.focus(); }, []);
  const update = (next: Work) => {
    setWork(next);
    setTemporary(!store.write(next));
  };
  const change = (next: Mode) => {
    setStatus("");
    setConnected(false);
    setLive(false);
    mark(false);
    setMode(next);
  };
  const selectVersion = (i: number) => { setPosition(i); change("source"); };
  const commit = (value: string) => {
    if (!value.trim()) return;
    // Ein Entwurf vergleicht sich mit der Fassung, aus der er entstand; „Restore“ mit der letzten davor.
    const last = work.versions.length;
    update({ versions: [...work.versions, value], bases: [...work.versions.map((_, i) => work.bases?.[i] ?? i), work.draft === undefined ? last : work.base ?? last] });
    setDiscarded(undefined);
    setPosition(versions.length);
    change("preview");
    setStatus("Save as a page to keep this version beyond this tab.");
  };
  const save = async (note?: string) => {
    if (saving || (note === undefined ? saved : !pageID || !note.trim())) return;
    setSaving(true);
    const made = note === undefined && key ? key : undefined;
    let settle = () => {};
    if (made) making.set(made, new Promise<void>(done => { settle = done; }));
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
        if (id && key) await writeArtifact(key + ":page", id).catch(() => setStatus("Saved in Private. The shortcut is available until you close this panel."));
      } else {
        // Was seit dem Absenden dazukam, ist noch nicht auf der Seite und bleibt stehen.
        if (feedbackDraft(pageID!).read() === note) feedbackDraft(pageID!).write("");
        setNote(now => now?.page === pageID && now?.text === note ? undefined : now);
        setStatus("Feedback added to the saved page.");
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not save this page. Try again.");
    } finally {
      if (made) making.delete(made);
      settle();
      setSaving(false);
    }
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
    if (revise?.(item, selection, instruction) === false) setStatus("Your message field already has text. Send or clear it, then ask again.");
  };
  const exportSource = () => {
    const name = exportFileName(item.title).replace(/\.md$/, "") + "." + (item.format === "markdown" ? "md" : item.format);
    download({ name, mime: fileType[item.format], data: new TextEncoder().encode(source), summary: "" });
    setStatus("Downloaded source. Files opened outside Based run without its sandbox.");
  };
  const framed = useIsPhone() && nativeScreens();
  const renderPreview = (data?: string) => <div className="artifact-preview" data-phone-width={phone || undefined}>
    {item.format === "markdown" ? <article className="chat-text">{markdown(source)}</article> :
      identity?.source === current && <ArtifactPreview key={generation + ":" + position + ":" + Boolean(counts || data !== undefined)}
        source={source} counts={counts} data={data} storageKey={item.format === "html" ? key : undefined}
        fix={revise ? ask : undefined} onMemory={setMemory} native={framed} />}
  </div>;
  const view = mode === "edit" ? "source" : mode;
  const copy = () => void copyText(source).then(ok => setStatus(ok ? label + " copied." : "Could not copy. Select the source to copy it."));
  const discard = () => {
    if (work.draft !== undefined && work.draft !== current) setDiscarded({ draft: work.draft, ...(work.base === undefined ? {} : { base: work.base }) });
    update({ versions: work.versions, ...(work.bases ? { bases: work.bases } : {}) }); change("source");
  };
  const undoDiscard = () => { update({ ...work, ...discarded }); setDiscarded(undefined); change("edit"); };
  const pickable: ArtifactChoice[] = [...versions.map((_, i) => ({
    label: i ? "Version " + (i + 1) : "Original", detail: position === i ? "Current" : "View source", ...(position === i ? { on: true as const } : {}), run: () => selectVersion(i),
  })).reverse(), ...related.map((a, i) => ({
    label: "Earlier answer " + (i + 1), detail: "View source", run: () => choose(a, "source"),
  })).reverse()];
  const canMark = !framed && project && scope && revise && !isGuest() && mode === "preview" && item.format === "html" && !connected && !live;
  const actions = [
    ...(canMark ? [{ label: "Mark changes", run: () => { setStatus(""); mark(true); } }] : []),
    ...(mode === "preview" && item.format === "html" && !isGuest() && featureVisible("connections") && !connected ? [{
      label: "Connect live data", icon: "database", run: () => { setLive(false); setConnected(true); },
    }] : []),
    { label: "Download " + label, icon: "download", run: exportSource },
    { label: phone ? "Fit to panel" : "Phone width", icon: "width", run: () => setPhone(!phone) },
    ...(mode === "preview" && memory ? [{ label: memory.on ? "Forget app state" : "Remember app state", icon: "archive", hint: memory.on ? "Erases it" : "Trusted apps only", run: memory.toggle }] : []),
    { label: "Restart preview", icon: "sync", run: () => { restart(g => g + 1); change("preview"); } },
    ...(position < versions.length - 1 && work.draft === undefined ? [{ label: "Restore as new version", run: () => commit(current) }] : []),
    ...(revise ? item.format === "markdown" ? [
      { label: "Shorten with Based", run: () => ask("Make this more concise without losing key facts.") },
      { label: "Polish with Based", run: () => ask("Improve clarity and grammar while preserving the voice.") },
    ] : [
      { label: "Review with Based", run: () => ask("Check for errors and fix them. Keep the design and functionality.") },
      { label: "Improve accessibility", run: () => ask("Improve accessibility, contrast and responsiveness.") },
    ] : []),
    ...(pageID && mode !== "edit" ? [{ label: "Add feedback to page", run: () => {
      // Schon offen: hinein, ohne das Getippte zu leeren.
      if (feedback === undefined) setFeedback("");
      else panel.current?.querySelector<HTMLTextAreaElement>(".artifact-feedback textarea")?.focus();
    } }] : []),
  ];
  // iPhone-App: Was um das Artefakt herum steht, zeichnet iOS; hier bleibt der Platz, an dem es läuft (mobile/ArtifactFrame.tsx).
  const bar = framed ? <NativeArtifactBar title={item.title} close={close} versions={pickable}
    artifacts={items.map((a, i) => ({ label: a.title, detail: formatLabel[a.format], ...(i === index ? { on: true as const } : {}), run: () => choose(a) }))}
    buttons={mode === "edit" ? [{ label: "Save version", icon: "check", disabled: !source.trim() || source === current, run: () => commit(source) }] : [
      mode === "preview" ? { label: "View source", icon: "terminal", run: () => change("source") } : { label: "View preview", icon: "image", run: () => change("preview") },
      ...(pageID && featureVisible("sharing") ? [{ label: "Share", icon: "export" as const, run: () => setSharing(pageID) }] : []),
    ]}
    more={[
      ...(mode === "edit" ? [{ label: "Discard edit", danger: true, onSelect: discard }] : [
        ...(before === undefined || mode === "changes" ? [] : [{ label: "View changes", onSelect: () => change("changes") }]),
        { label: work.draft === undefined ? "Edit source" : "Resume draft", onSelect: () => change("edit") },
        ...(discarded && work.draft === undefined ? [{ label: "Undo discard", onSelect: undoDiscard }] : []),
        ...(revise ? [{ label: "Ask for changes", onSelect: () => ask() }] : []),
        pageID ? { label: "Open page", onSelect: () => navigate({ name: "page", id: pageID }) } : { label: saved ? "Saved" : "Save as page", disabled: saved || saving || lookedUp !== source, onSelect: () => void save() },
      ]), {}, { label: "Copy " + label, onSelect: copy },
      // Breiter als das Telefon ist es hier ohnehin nie.
      ...actions.filter(a => a.icon !== "width").map(({ label, run, ...a }) => ({ label, onSelect: run, ...("hint" in a && a.hint ? { description: a.hint } : {}) })),
    ]} /> : null;
  if (marking && canMark && revise) return <aside className="artifact-panel" ref={panel} aria-label="Chat artifacts"
    data-expanded={expanded || undefined} onKeyDown={e => {
      if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); mark(false); }
    }}>
    <header><strong className="t-label">{item.title}</strong></header>
    <PreviewNotes key={JSON.stringify([scope, position, source])} version={position + 1} project={scope} source={source}
      cancel={() => mark(false)} prepare={message => {
        if (!revise(item, "", message)) return false;
        mark(false); expand(false); return true;
      }} />
  </aside>;
  return <aside className="artifact-panel" data-framed={framed || undefined} data-expanded={expanded || undefined} ref={panel} aria-label="Chat artifacts" onKeyDown={e => {
    if (e.key !== "Escape" || e.defaultPrevented || sharing || menu || (e.target as HTMLElement).closest('[role="dialog"]')) return;
    e.preventDefault(); e.stopPropagation();
    if (feedback?.trim() && !asked) setAsked(true);
    else if (feedback !== undefined) setFeedback(undefined);
    else if (mode === "edit") change("source");
    else if (expanded) expand(false);
    else close();
  }}>
    {bar ?? <><header>
      {items.length > 1 ? <BasedPicker label="Artifact" testID="artifact-picker" value={String(index)}
        options={items.map((a, i) => ({ id: String(i), label: `${i + 1} · ${a.title}` }))}
        onChange={id => choose(items[Number(id)]!)} /> : <strong className="t-label" title={item.title}>{item.title}</strong>}
      <BasedIconButton label="Version history" icon={<Icon name="history" />} menu={{ expanded: menu === "versions" }} onClick={at => {
        setMenu("versions");
        showMenu(pickable.map(({ label, detail, run }) => ({ label, hint: detail!, run })), at, { label: "Version history", onClose: () => setMenu("") });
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
      <BasedIconButton label={"Copy " + label} icon={<Icon name="duplicate" />} onClick={copy} />
      <BasedIconButton label="Artifact actions" icon={<Icon name="more" />} menu={{ expanded: menu === "actions" }} onClick={at => {
        setMenu("actions");
        showMenu(actions, at, { label: "Artifact actions", onClose: () => setMenu("") });
      }} />
    </section></>}
    {mode === "preview" ? item.format === "html" && !isGuest() ?
      <ArtifactData on={connected} client={client} projectID={project ? scope : undefined} render={renderPreview} close={() => setConnected(false)} />
      : renderPreview() : mode === "edit" ? <section className="artifact-edit">
      <BasedTextArea label={"Edit " + label} value={source} rows={14} autoFocus maxLength={blockCommands.HTML_FILE_MAX_CHARS}
        onChange={draft => { setDiscarded(undefined); update({ versions: work.versions, ...(work.bases ? { bases: work.bases } : {}), draft, base: work.draft === undefined ? position : work.base ?? position }); }} />
    </section> : mode === "changes" ? <Changes before={before ?? ""} after={source} /> :
      <pre tabIndex={0}><code>{source}</code></pre>}
    {!marking && mode === "preview" && !connected && canLive && tasks && <BasedCheck label={"Live " + (project ? "project" : "workspace") + " request counts"}
      checked={live} description="Share total, completed and awaiting review with this preview. Changes restart it." onChange={setLive} />}
    {work.draft !== undefined && mode !== "edit" && !framed && <BasedButton variant="ghost" label="Resume unsaved edit" onClick={() => change("edit")} />}
    {discarded && work.draft === undefined && !framed && <BasedButton variant="ghost" label="Undo discard" onClick={undoDiscard} />}
    {feedback !== undefined && pageID && <section className="artifact-feedback">
      <BasedTextArea label="Feedback on the saved page" rows={2} maxLength={2000} value={feedback} onChange={setFeedback} />
      <p className="t-desc">Everyone with access to this page can read this note.</p>
      {asked && <p className="t-desc" role="status">Not saved yet. Press Esc again to discard.</p>}
      <BasedButton variant="ghost" label="Cancel" disabled={saving} onClick={() => setFeedback(undefined)} />
      <BasedButton label="Add feedback" disabled={!feedback.trim()} busy={saving} onClick={() => void save(feedback)} />
    </section>}
    {pageID && featureVisible("sharing") ? <div className="artifact-talk" ref={setTalkPlace} /> : null}
    {framed ? pageID && featureVisible("sharing") ? <PageDiscussion key={pageID} client={client} pageID={pageID} place={talkPlace} /> : null : <footer>
      {versions.length > 1 && <span className="t-desc">v{position + 1} / {versions.length}</span>}
      {revise && !marking && <BasedButton variant="ghost" label="Ask for changes" onClick={() => ask()} />}
      {mode === "edit" ? <>
        <BasedButton variant="ghost" label="Discard edit" onClick={discard} />
        <BasedButton label="Save version" disabled={!source.trim() || source === current} onClick={() => commit(source)} />
      </> : pageID ? <>
        {featureVisible("sharing") && <PageDiscussion key={pageID} client={client} pageID={pageID} place={talkPlace} />}
        <BasedButton variant="secondary" label="Open page" onClick={() => navigate({ name: "page", id: pageID })} />
        {featureVisible("sharing") && <BasedButton label="Share" onClick={() => setSharing(pageID)} />}
      </> : <BasedButton label={saved ? "Saved" : "Save as page"} disabled={saved || lookedUp !== source} busy={saving} onClick={() => void save()} />}
    </footer>}
    {sharing && <SharePanel pageID={sharing} title={item.title} onNavigate={navigate} onClose={() => setSharing("")} />}
    {temporary && <p role="alert" className="t-desc">Tab storage unavailable. Download your work before leaving.</p>}
    {status && <p role="status" className="t-desc">{status}</p>}
  </aside>;
}
