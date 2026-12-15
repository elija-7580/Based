// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Seite einer Aufnahme (Bereich „Calls“, Aufbau nach Vorbild Macro): Titel, Sprecher und Zeit, Wiedergabe, die
// Zusammenfassung und das Transkript, in dem ein Klick an die Stelle springt. Gelesen wird der Meeting-Block auf
// seiner Seite (dieselben Records wie der Block im Editor); Notizen stehen weiter auf der Seite („Open notes“).
import { guarded } from "../shell/ViewBoundary.js";
import { Connected } from "../components/Connected.js";
import {
  findMeetingSection, meetingInfo, meetingSummaryTexts, meetingTranscript, plainText, speakerName, splitCitations, timecode, transcriptParagraphs, transcriptText,
  type MeetingTrack, type WorkspaceStore,
} from "@based/core";
import { BasedButton, BasedConfirm, BasedDialog, BasedField, BasedMenu, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { chatWrite, loadChatRuntime } from "../chat/load.js";
import { meetingHost } from "../editorSlot.js";
import { aiEnabled } from "../shell/ai.js";
import type { Route } from "../shell/router.js";
import type { PageReplica, ShellState, StoreClient } from "../worker/client.js";
import { takeJump } from "./jump.js";
import { TITLE_SYSTEM, activeIndex, askPrompt, callMarkdown, cleanTitle, dateTimeLabel, durationLabel, fileName, isDefaultTitle, rangeLabel, statusLabel, titlePrompt } from "./model.js";
import { CallPlayer, RATES, totalSeconds } from "./player.js";
import { useDetailKeys } from "../shell/areaKeys.js";
import { CallsSidebar } from "./CallsSidebar.js";
import "./calls.css";

const SWIFT_EPOCH_MS = 978_307_200_000;
const WIDE_PX = 1108;
const NO_TRACKS: readonly MeetingTrack[] = [];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const noop = () => () => undefined;

type Found = { pageID: string } | "missing" | undefined;

function useReplica(client: StoreClient, pageID: string | undefined): WorkspaceStore | undefined {
  const [store, setStore] = useState<WorkspaceStore>();
  useEffect(() => {
    if (!pageID) return;
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(pageID).then((r) => {
      if (alive) { opened = r; setStore(r.store); } else r.close();
    }, () => undefined);
    return () => { alive = false; opened?.close(); setStore(undefined); };
  }, [client, pageID]);
  useSyncExternalStore(store ? (fn) => store.observe(() => fn()) : noop, () => store?.revision ?? -1);
  return store;
}

/** Ist der Inhalt breit genug für das Transkript neben der Zusammenfassung? */
function useWide(): [(el: HTMLDivElement | null) => void, boolean] {
  const [wide, setWide] = useState(false);
  const observer = useRef<ResizeObserver | undefined>(undefined);
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!el) return;
    observer.current = new ResizeObserver(([entry]) => setWide((entry?.contentRect.width ?? 0) >= WIDE_PX));
    observer.current.observe(el);
  }, []);
  return [ref, wide];
}

export const CallScreen = guarded("CallScreen", CallScreenContent);
function CallScreenContent({ client, state, callID, onNavigate, onOpenPage }: { client: StoreClient; state: ShellState; callID: string; onNavigate: (r: Route) => void; onOpenPage: (id: string) => void }) {
  const [found, setFound] = useState<Found>();
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.calls<{ pageID: string } | undefined>({ op: "get", id: callID }).then((r) => { if (live) setFound(r ?? "missing"); }, () => { if (live) setFound("missing"); });
    return () => { live = false; };
  }, [client, callID, state.ready, state.titles]);
  const pageID = typeof found === "object" ? found.pageID : undefined;
  const store = useReplica(client, pageID);
  const [ref, wide] = useWide();
  const back = () => onNavigate({ name: "calls" });
  const block = store?.blocks.get(callID);

  return (
    <div className="content" data-testid="call-screen" ref={ref}>
      <CallsSidebar client={client} state={state} currentID={callID} onNavigate={onNavigate} />
      {found === "missing" || (store && block?.type !== "meeting") ? (
        <div className="call">
          <p className="t-desc call-note" data-testid="call-missing">This call no longer exists. It may be in the Trash. <BasedButton label="Back to Calls" variant="ghost" onClick={back} /></p>
        </div>
      ) : !store || !pageID ? (
        <div className="call"><p className="t-desc" aria-busy="true">Loading call…</p></div>
      ) : (
        <Call client={client} store={store} id={callID} pageID={pageID} wide={wide} onBack={back} onNavigate={onNavigate} onOpenPage={onOpenPage} />
      )}
    </div>
  );
}

function Call({ client, store, id, pageID, wide, onBack, onNavigate, onOpenPage }: {
  client: StoreClient; store: WorkspaceStore; id: string; pageID: string; wide: boolean; onBack: () => void; onNavigate: (r: Route) => void; onOpenPage: (id: string) => void;
}) {
  const host = meetingHost();
  const hs = useSyncExternalStore(host ? host.subscribe : noop, () => host?.getState());
  const info = meetingInfo(store, id);
  const title = plainText(store.blocks.get(id)?.text) || "Call";
  const tracks = info?.tracks ?? NO_TRACKS;
  const total = totalSeconds(tracks, info?.duration);
  const startMs = info?.startedAt !== undefined ? info.startedAt * 1000 + SWIFT_EPOCH_MS : undefined;
  const endMs = info?.endedAt !== undefined ? info.endedAt * 1000 + SWIFT_EPOCH_MS : startMs !== undefined && info?.duration ? startMs + info.duration * 1000 : undefined;
  const recordingHere = hs?.meetingID === id && hs.recording;
  const summarizing = hs?.summarizing.includes(id) ?? false;
  const processing = (hs?.processing.includes(id) ?? false) || info?.status === "processing";

  // MARK: Wiedergabe
  const urls = useRef(new Map<string, string>());
  const player = useMemo(() => new CallPlayer(async (assetID) => {
    const known = urls.current.get(assetID);
    if (known) return known;
    const r = await client.assetGet(assetID);
    if (!r.ok) throw new Error(r.message);
    const u = URL.createObjectURL(new Blob([r.bytes]));
    urls.current.set(assetID, u);
    return u;
  }, tracks, total), [client, id]); // Spuren kommen über setTracks nach
  useEffect(() => { player.setTracks(tracks, total); }, [player, tracks, total]);
  useEffect(() => {
    const made = urls.current;
    return () => { player.dispose(); for (const u of made.values()) URL.revokeObjectURL(u); made.clear(); };
  }, [player]);
  const ps = useSyncExternalStore(player.subscribe, player.getState);
  const hasRecording = tracks.length > 0;

  // MARK: Transkript
  const segments = useMemo(() => meetingTranscript(store, id), [store, id, store.revision]); // revision zählt Änderungen
  const paragraphs = useMemo(() => transcriptParagraphs(segments), [segments]);
  const starts = useMemo(() => paragraphs.map((p) => p.start), [paragraphs]);
  const active = ps.playing || ps.position > 0 ? activeIndex(starts, ps.position) : -1;
  const lines = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (active < 0 || !ps.playing) return;
    lines.current?.querySelector(`[data-line="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, ps.playing]);
  // Tastatur: Esc zurück zur Liste, Leertaste spielt ab oder hält an, Pfeile springen 10 s.
  const keys = useMemo(() => ({ " ": () => { if (hasRecording) player.toggle(); }, ArrowLeft: () => player.skip(-10), ArrowRight: () => player.skip(10) }), [player, hasRecording]);
  useDetailKeys(onBack, keys);
  const playFrom = useCallback((s: number) => { if (hasRecording) void player.play(s); else player.seek(s, false); }, [player, hasRecording]);

  const [view, setView] = useState<"summary" | "transcript">("summary");
  // Sprung aus der Suche: an die Fundstelle, Transkript zeigen.
  useEffect(() => {
    const s = takeJump(id);
    if (s === undefined) return;
    setView("transcript");
    player.seek(s, false);
  }, [id, player]);

  // MARK: Zusammenfassung
  const summaryID = findMeetingSection(store, id, "summary");
  const summary = summaryID ? summaryBlocks(store, summaryID) : [];
  const [error, setError] = useState<string>();
  const aiOn = aiEnabled() && host?.summaryAvailable?.() !== false;
  const generate = async () => {
    if (!host) return;
    setError(undefined);
    try {
      await host.summarize(store, id);
      const failed = host.errorFor(id);
      if (failed) { setError(failed); return; }
      // Trägt die Aufnahme noch den Titel vom Anlegen, bekommt sie einen nach ihrem Inhalt – nie über einen eigenen hinweg.
      const text = meetingSummaryTexts(store, id).join("\n");
      if (!text || !isDefaultTitle(plainText(store.blocks.get(id)?.text))) return;
      const named = cleanTitle(await chatWrite(client, TITLE_SYSTEM, titlePrompt(text), new AbortController().signal).catch(() => ""));
      if (named && isDefaultTitle(plainText(store.blocks.get(id)?.text))) await client.calls({ op: "rename", id, title: named });
    } catch (e) {
      setError(message(e));
    }
  };

  // MARK: Menü
  const [renaming, setRenaming] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const rename = async () => {
    const name = renaming?.trim();
    if (name) await client.calls({ op: "rename", id, title: name });
    setRenaming(undefined);
  };
  const remove = async () => {
    player.pause();
    await client.calls({ op: "delete", id });
    setDeleting(false);
    onBack();
  };
  const download = async () => {
    for (const t of tracks) {
      const r = await client.assetGet(t.asset.id);
      if (!r.ok) { setError(r.message); return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([r.bytes], { type: t.asset.mime ?? "audio/webm" }));
      a.download = t.asset.name || `${title}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    }
  };
  const exportMarkdown = () => {
    const md = callMarkdown({ title, when: startMs !== undefined ? rangeLabel(startMs, endMs) : undefined, speakers: (info?.speakers ?? []).map((x) => x.name), summary, transcript: transcriptText(segments, info) });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
    a.download = fileName(title, "md");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const ask = async () => {
    const rt = await loadChatRuntime();
    rt.chatController(client);
    rt.askBased(askPrompt(title, id));
  };

  const speakers = (info?.speakers ?? []).map((s) => s.name);
  const hasTranscriber = host?.hasTranscriber() ?? false;

  const summarySection = (
    <section className="call-section call-switched" aria-label="Summary" data-testid="call-summary">
      <h2 className="t-section">Summary</h2>
      {summarizing ? (
        <p className="t-desc" role="status">Generating summary…</p>
      ) : summary.length > 0 ? (
        <>
          <div className="call-summary t-body">{renderSummary(summary, playFrom)}</div>
          {aiOn && host?.hasSummaryEngine() && segments.length > 0 ? <p className="call-note"><BasedButton label="Regenerate summary" variant="ghost" onClick={() => void generate()} /></p> : null}
        </>
      ) : segments.length === 0 ? (
        <p className="t-desc call-note" data-testid="call-no-transcript">
          {recordingHere ? "The summary is written from the transcript once you stop the recording."
            : processing ? "The transcript is being written. The summary comes after it."
            : !hasRecording ? "Nothing is recorded yet, so there is no transcript or summary."
            : hasTranscriber ? "This recording has no transcript yet. Open the notes to transcribe it."
            : "This recording has no transcript yet. Turn on transcription and Based writes one on this device."}
          {!recordingHere && !processing && hasRecording && !hasTranscriber ? <BasedButton label="Turn on transcription" variant="ghost" onClick={() => onNavigate({ name: "settings", page: "meetings" })} /> : null}
          {!recordingHere && !processing && hasRecording && hasTranscriber ? <BasedButton label="Open notes" variant="ghost" onClick={() => onOpenPage(pageID)} /> : null}
        </p>
      ) : !aiOn ? (
        <p className="t-desc" data-testid="call-no-ai">No summary. Summaries are written by an AI model, and AI is turned off.</p>
      ) : !host?.hasSummaryEngine() ? (
        <p className="t-desc call-note" data-testid="call-no-engine">
          No summary yet. Set up a model and Based writes one from the transcript.
          <BasedButton label="Set up a model" variant="ghost" onClick={() => onNavigate({ name: "settings", page: "agents" })} />
        </p>
      ) : (
        <p className="call-note"><BasedButton label="Generate summary" onClick={() => void generate()} /></p>
      )}
      {error ? <p className="t-desc" role="alert">{error}</p> : null}
    </section>
  );

  const transcriptSection = (
    <section className="call-transcript call-switched" aria-label="Transcript" data-testid="call-transcript">
      <h2 className="t-section">Transcript</h2>
      {paragraphs.length === 0 ? (
        <p className="t-desc">{processing ? "The transcript is being written…" : recordingHere ? "The transcript appears here while you record." : "No transcript yet."}</p>
      ) : (
        <ul className="call-lines" ref={lines}>
          {paragraphs.map((p, i) => (
            <li key={p.id} className="call-line" data-line={i} data-active={i === active ? "" : undefined}
              onClick={(e) => { if (!(e.target as HTMLElement).closest("button") && !window.getSelection()?.toString()) playFrom(p.start); }}>
              <strong>{speakerName(info, p.speaker)}</strong>
              <BasedButton label={timecode(p.start)} variant="ghost" ariaLabel={`${hasRecording ? "Play from" : "Go to"} ${timecode(p.start)}`} onClick={() => playFrom(p.start)} />
              <p>{p.text}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="call" data-wide={wide ? "" : undefined}>
      <div className="call-top">
        {/* Zurück zu Calls: über den gemeinsamen Seitenkopf (Calendar / Calls / Recording) und Esc (13.12.2026). */}
        <span />
        <div className="call-actions">
          {aiOn ? <BasedButton label="Ask Based" onClick={() => void ask()} /> : null}
          <BasedMenu label="More" align="end" items={[
            { label: "Rename", onSelect: () => setRenaming(title) },
            { label: "Open notes", description: "The page this recording is on", onSelect: () => onOpenPage(pageID) },
            { label: "Download recording", onSelect: () => void download(), disabled: !hasRecording },
            { label: "Export as Markdown", description: "Summary and transcript as a file", onSelect: exportMarkdown, disabled: segments.length === 0 && summary.length === 0 },
            {},
            { label: "Delete", danger: true, onSelect: () => setDeleting(true) },
          ]} />
        </div>
      </div>
      <header className="call-head">
        <h1 className="t-heading" data-testid="call-title">{title}</h1>
        <p className="t-desc" data-testid="call-meta">{[speakers.join(", "), startMs !== undefined ? rangeLabel(startMs, endMs) : ""].filter(Boolean).join(" · ") || "Not recorded yet"}</p>
      </header>

      {recordingHere ? (
        <p className="call-note" role="status" data-testid="call-recording">
          <span className="t-label">{hs?.paused ? "Paused" : "Recording"} · {timecode(hs?.elapsed ?? 0)}</span>
          <BasedButton label="Stop" variant="primary" onClick={() => void host?.stop()} />
          <BasedButton label="Open notes" variant="ghost" onClick={() => onOpenPage(pageID)} />
        </p>
      ) : hasRecording ? (
        <div className="call-player" role="group" aria-label="Recording" data-testid="call-player">
          <BasedButton label={ps.playing ? "Pause" : "Play"} variant="primary" busy={ps.loading} onClick={() => player.toggle()} />
          <BasedButton label="−10 s" ariaLabel="Back 10 seconds" variant="ghost" onClick={() => player.skip(-10)} />
          <BasedButton label="+10 s" ariaLabel="Forward 10 seconds" variant="ghost" onClick={() => player.skip(10)} />
          <input className="call-player-track" type="range" aria-label="Position" min={0} max={Math.max(1, Math.round(total))} step={1} value={Math.min(Math.round(ps.position), Math.round(total))}
            onChange={(e) => player.seek(Number(e.target.value))} />
          <span className="t-meta call-player-time">{timecode(ps.position)} / {timecode(total)}</span>
          <BasedPicker label="Speed" value={String(ps.rate)} defaultValue="1" onChange={(v) => player.setRate(Number(v))} options={RATES.map((r) => ({ id: String(r), label: `${r}×` }))} />
          {ps.error ? <span className="t-desc" role="alert">{ps.error}</span> : null}
        </div>
      ) : info?.status === "ready" || !info ? (
        <p className="t-desc call-note" data-testid="call-not-recorded">
          Nothing is recorded yet.
          {host?.canRecord() ? <BasedButton label="Start recording" variant="primary" onClick={() => void host.start(store, id, { systemAudio: host.systemAudioByDefault?.() ?? false })} /> : null}
          <BasedButton label="Open notes" variant="ghost" onClick={() => onOpenPage(pageID)} />
        </p>
      ) : (
        <p className="t-desc" data-testid="call-no-recording">This call has no recording on this device.</p>
      )}
      {hs?.meetingID === id && hs.error ? <p className="t-desc" role="alert">{hs.error}</p> : null}

      {wide ? null : (
        <BasedSwitcher label="Show" value={view} onChange={(v) => setView(v === "transcript" ? "transcript" : "summary")} items={[{ id: "summary", label: "Summary" }, { id: "transcript", label: "Transcript" }]} />
      )}
      <div className="call-body">
        {wide || view === "summary" ? (
          <div className="call-main">
            {summarySection}
            <section className="call-section" aria-label="Details">
              <h2 className="t-section">Details</h2>
              <dl className="call-details" data-testid="call-details">
                <dt>Started</dt><dd>{startMs !== undefined ? dateTimeLabel(startMs) : "–"}</dd>
                <dt>Ended</dt><dd>{endMs !== undefined ? dateTimeLabel(endMs) : "–"}</dd>
                <dt>Duration</dt><dd>{recordingHere ? "In progress" : total > 0 ? durationLabel(total) : "–"}</dd>
                <dt>Status</dt><dd>{recordingHere ? "In progress" : statusLabel(info?.status ?? "ready")}</dd>
                {info?.attendees?.length ? <><dt>Attendees</dt><dd>{info.attendees.join(", ")}</dd></> : null}
              </dl>
              <p className="call-note"><BasedButton label="Open notes" variant="ghost" onClick={() => onOpenPage(pageID)} /></p>
            </section>
            <Connected client={client} id={id} title={title} />
          </div>
        ) : null}
        {wide || view === "transcript" ? transcriptSection : null}
      </div>

      <BasedDialog open={renaming !== undefined} onClose={() => setRenaming(undefined)} title="Rename call" form testID="call-rename"
        actions={<><BasedButton label="Cancel" variant="ghost" onClick={() => setRenaming(undefined)} /><BasedButton label="Rename" variant="primary" onClick={() => void rename()} /></>}>
        <BasedField label="Name" value={renaming ?? ""} onChange={setRenaming} onEnter={() => void rename()} />
      </BasedDialog>
      <BasedConfirm open={deleting} onClose={() => setDeleting(false)} title="Delete this call?" actionLabel="Delete" onConfirm={remove}
        description="The recording, its transcript and its summary go to the Trash with their page. If the page holds other notes, only the recording is removed. You can undo this." />
    </div>
  );
}

interface SummaryBlock { id: string; kind: "heading" | "item" | "text"; text: string }

/** Blöcke der Zusammenfassung in Lesereihenfolge (verschachtelte Listen flach). */
function summaryBlocks(store: WorkspaceStore, section: string): SummaryBlock[] {
  const out: SummaryBlock[] = [];
  for (const id of store.descendants(section)) {
    const b = store.blocks.get(id);
    if (!b || b.trashedAt !== undefined) continue;
    const text = plainText(b.text);
    if (!text) continue;
    out.push({ id, text, kind: /head/i.test(b.type) ? "heading" : /bullet|number|todo|list/i.test(b.type) ? "item" : "text" });
  }
  return out;
}

function cited(text: string, onPlay: (s: number) => void): ReactNode {
  return splitCitations(text).map((part, i) => ("seconds" in part
    ? <a key={i} className="call-cite" href="#" onClick={(e) => { e.preventDefault(); onPlay(part.seconds); }}>{part.text}</a>
    : part.text));
}

function renderSummary(blocks: readonly SummaryBlock[], onPlay: (s: number) => void): ReactNode[] {
  const out: ReactNode[] = [];
  let items: SummaryBlock[] = [];
  const flush = () => {
    if (!items.length) return;
    const list = items;
    items = [];
    out.push(<ul key={"l" + list[0]!.id}>{list.map((b) => <li key={b.id}>{cited(b.text, onPlay)}</li>)}</ul>);
  };
  for (const b of blocks) {
    if (b.kind === "item") { items.push(b); continue; }
    flush();
    out.push(b.kind === "heading" ? <h3 key={b.id} className="t-label">{cited(b.text, onPlay)}</h3> : <p key={b.id}>{cited(b.text, onPlay)}</p>);
  }
  flush();
  return out;
}
