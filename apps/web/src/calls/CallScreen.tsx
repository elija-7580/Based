// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Seite einer Aufnahme (Bereich „Calls“, Aufbau nach Vorbild Macro): Titel, Sprecher und Zeit, Wiedergabe, die
// Zusammenfassung und das Transkript, in dem ein Klick an die Stelle springt. Gelesen wird der Meeting-Block auf
// seiner Seite (dieselben Records wie der Block im Editor); Notizen stehen weiter auf der Seite („Open notes“).
import { ModelState } from "../components/ModelState.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { guarded } from "../shell/ViewBoundary.js";
import { Connected } from "../components/Connected.js";
import {
  findMeetingSection, meetingInfo, meetingNotesText, meetingSummaryTexts, meetingTranscript, plainText, speakerName, splitCitations, timecode, transcriptParagraphs, transcriptText,
  type MeetingTrack, type WorkspaceStore,
} from "@based/core";
import { BasedButton, BasedConfirm, BasedInlineName, BasedMenu, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { namedView, useViewDetail } from "../chat/viewContext.js";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { chatWrite, loadChatRuntime } from "../chat/load.js";
import { meetingHost } from "../editorSlot.js";
import { aiEnabled } from "../shell/ai.js";
import { readDeadline } from "../shell/readDeadline.js";
import type { Navigate, Route } from "../shell/router.js";
import type { PageReplica, ShellState, StoreClient } from "../worker/client.js";
import { setCallKind, useCallKind } from "./kind.js";
import { takeJump, type CallJump } from "./jump.js";
import { Attendees } from "./Attendees.js";
import { TranscriptDialog } from "./TranscriptDialog.js";
import { TranscriptTask, type Passage } from "./TranscriptTask.js";
import { TITLE_SYSTEM, activeIndex, askPrompt, callMarkdown, cleanTitle, dateTimeLabel, durationLabel, fileName, isDefaultTitle, listRoute, rangeLabel, statusLabel, titlePrompt } from "./model.js";
import { soundBlob } from "../meeting/player.js";
import { CallPlayer, RATES, totalSeconds } from "./player.js";
import { useDetailKeys, useListKeys } from "../shell/areaKeys.js";
import { useScreenKeys } from "../shell/screenKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import { runUndoable } from "../shell/pageUndo.js";
import { CallsSidebar } from "./CallsSidebar.js";
import "./calls.css";

const SWIFT_EPOCH_MS = 978_307_200_000;
const WIDE_PX = 1108;
const NO_TRACKS: readonly MeetingTrack[] = [];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const noop = () => () => undefined;

type Found = { pageID: string; kind: "meeting" | "voiceNote" } | "missing" | "failed" | undefined;

/** `false`: die Seite ließ sich nicht öffnen (`attempt` hochzählen versucht es erneut). */
function useReplica(client: StoreClient, pageID: string | undefined, attempt: number): WorkspaceStore | false | undefined {
  const [store, setStore] = useState<WorkspaceStore>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!pageID) return;
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(pageID).then((r) => {
      if (alive) { opened = r; setStore(r.store); } else r.close();
    }, () => { if (alive) setFailed(true); });
    return () => { alive = false; opened?.close(); setStore(undefined); };
  }, [client, pageID, attempt]);
  useSyncExternalStore(store ? (fn) => store.observe(() => fn()) : noop, () => store?.revision ?? -1);
  return store ?? (failed ? false : undefined);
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
function CallScreenContent({ client, state, callID, viewID, onSettle, onNavigate, onOpenPage }: { client: StoreClient; state: ShellState; callID: string; /** Offener Reiter aus der Adresse: „Zurück“ landet wieder auf ihm. */ viewID?: "transcript" | undefined; onSettle?: ((r: Route) => void) | undefined; onNavigate: Navigate; onOpenPage: (id: string) => void }) {
  const [found, setFound] = useState<Found>();
  const [attempt, setAttempt] = useState(0);
  const revision = useObjectRevision(client);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.calls<Exclude<Found, string>>({ op: "get", id: callID }).then((r) => { if (!live) return; if (r) setCallKind(callID, r.kind); setFound(r ?? "missing"); }, () => { if (live) setFound((known) => (typeof known === "object" ? known : "failed")); });
    return () => { live = false; };
  }, [client, callID, state.ready, state.titles, revision, attempt]);
  const pageID = typeof found === "object" ? found.pageID : undefined;
  const store = useReplica(client, pageID, attempt);
  const [ref, wide] = useWide();
  const voice = useCallKind(callID) === "voiceNote";
  const back = () => onNavigate(listRoute(voice ? "voice" : "meetings"), { up: true });
  const block = store ? store.blocks.get(callID) : undefined;
  const backButton = <BasedButton label={voice ? "Back to Voice notes" : "Back to Meetings"} variant="ghost" onClick={back} />;

  return (
    <div className="content" data-testid="call-screen" ref={ref}>
      <CallsSidebar client={client} state={state} currentID={callID} onNavigate={onNavigate} />
      {found === "missing" || (store && block?.type !== "meeting") ? (
        <div className="call">
          <p className="t-desc call-note" data-testid="call-missing">This recording no longer exists. It may be in the Trash. {backButton}</p>
        </div>
      ) : found === "failed" || store === false ? (
        <div className="call">
          <p className="t-desc call-note" role="alert" data-testid="call-failed">Couldn’t load this recording. <BasedButton label="Retry" onClick={() => { setFound((known) => (known === "failed" ? undefined : known)); setAttempt((n) => n + 1); }} /> {backButton}</p>
        </div>
      ) : !store || !pageID ? (
        <div className="call"><p className="t-desc" aria-busy="true">Loading recording…</p></div>
      ) : (
        <Call key={callID} voice={voice} viewID={viewID} onSettle={onSettle} client={client} store={store} id={callID} pageID={pageID} readOnly={state.status.state === "readonly"} wide={wide} onBack={back} onNavigate={onNavigate} onOpenPage={onOpenPage} />
      )}
    </div>
  );
}

function Call({ voice, viewID, onSettle, client, store, id, pageID, readOnly, wide, onBack, onNavigate, onOpenPage }: {
  /** Eine Sprachnotiz heißt auch auf ihrer Seite so, nicht „meeting“. */ voice: boolean;
  viewID: "transcript" | undefined; onSettle: ((r: Route) => void) | undefined;
  readOnly: boolean;
  client: StoreClient; store: WorkspaceStore; id: string; pageID: string; wide: boolean; onBack: () => void; onNavigate: (r: Route) => void; onOpenPage: (id: string) => void;
}) {
  const host = meetingHost();
  const hs = useSyncExternalStore(host ? host.subscribe : noop, () => host?.getState());
  const info = meetingInfo(store, id);
  const title = plainText(store.blocks.get(id)?.text) || "Call";
  useViewDetail("call", `call:${id}`, namedView("Call", title), `The user has the recorded call ${namedView("", title).trim()} open (meeting id: ${id}). Read it with read_meeting; part=transcript reads what was said.`);
  const tracks = info?.tracks ?? NO_TRACKS;
  const total = totalSeconds(tracks, info?.duration);
  const startMs = info?.startedAt !== undefined ? info.startedAt * 1000 + SWIFT_EPOCH_MS : undefined;
  const endMs = info?.endedAt !== undefined ? info.endedAt * 1000 + SWIFT_EPOCH_MS : startMs !== undefined && info?.duration ? startMs + info.duration * 1000 : undefined;
  const recordingHere = hs?.meetingID === id && hs.recording;
  /** Gerade nimmt ein anderes Meeting auf: hier ginge „Start recording“ ins Leere. */
  const otherRecording = hs?.recording && hs.meetingID !== id ? hs.meetingID : undefined;
  const summarizing = hs?.summarizing.includes(id) ?? false;
  const processing = (hs?.processing.includes(id) ?? false) || info?.status === "processing";

  // MARK: Wiedergabe
  const urls = useRef(new Map<string, string>());
  const player = useMemo(() => new CallPlayer(async (assetID) => {
    const known = urls.current.get(assetID);
    if (known) return known;
    const r = await client.assetGet(assetID);
    if (!r.ok) throw new Error(r.message);
    const u = URL.createObjectURL(soundBlob(r.bytes));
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
  // Eine importierte Datei hat keinen Beginn, nur den Zeitpunkt des Imports: nicht „Not recorded yet“ über der Aufnahme.
  const importedMs = hasRecording && startMs === undefined ? endMs : undefined;

  // MARK: Transkript
  const segments = useMemo(() => meetingTranscript(store, id), [store, id, store.revision]); // revision zählt Änderungen
  const [passage, setPassage] = useState<Passage>();
  const canCreate = !readOnly && info?.status === "done" && !info.transcribePending && !processing;
  const paragraphs = useMemo(() => transcriptParagraphs(segments), [segments]);
  const starts = useMemo(() => paragraphs.map((p) => p.start), [paragraphs]);
  const [source, setSource] = useState<{ seconds: number; segmentID?: string }>();
  const [missingSource, setMissingSource] = useState(false);
  const [view, setViewState] = useState<"summary" | "transcript">(viewID ?? "summary");
  useEffect(() => { setViewState(viewID ?? "summary"); }, [viewID]);
  const setView = useCallback((next: "summary" | "transcript") => {
    setViewState(next);
    onSettle?.({ name: "call", id, ...(next === "transcript" ? { view: next } : {}) });
  }, [onSettle, id]);
  const active = source?.segmentID ? paragraphs.findIndex((p) => p.segments.some((s) => s.id === source.segmentID))
    : source || ps.playing || ps.position > 0 ? activeIndex(starts, source?.seconds ?? ps.position) : -1;
  const lines = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (active < 0 || (!ps.playing && !source)) return;
    const row = lines.current?.querySelector(`[data-line="${active}"]`);
    (row?.querySelector(".call-source") ?? row)?.scrollIntoView({ block: "nearest" });
  }, [active, ps.playing, source, view, wide]);
  useEffect(() => {
    if (source && (ps.playing || Math.min(source.seconds, total) !== ps.position)) setSource(undefined);
  }, [source, ps.playing, ps.position, total]);
  // Tastatur: Esc zurück zur Liste, Leertaste spielt ab oder hält an, Pfeile springen 10 s.
  const keys = useMemo(() => ({ " ": () => { if (hasRecording) player.toggle(); }, ArrowLeft: () => player.skip(-10), ArrowRight: () => player.skip(10) }), [player, hasRecording]);
  useDetailKeys(onBack, keys);
  // J/K gehen durch die Absätze des Transkripts; Enter spielt ab dort, T legt daraus eine Aufgabe an (Kappen am Absatz).
  const root = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<string>();
  useListKeys(root, ".call-line", true);
  const rate = (by: 1 | -1) => {
    const next = RATES[RATES.findIndex((r) => r === ps.rate) + by];
    if (hasRecording && next) player.setRate(next);
  };
  const playFrom = useCallback((s: number) => {
    if (hasRecording) void player.play(s);
    else { player.seek(s, false); setSource({ seconds: s }); setView("transcript"); }
  }, [player, hasRecording, setView]);

  // A timestamp of 0 is a valid result. Resolve task links against the latest transcript before jumping.
  const jump = useRef<CallJump | undefined>(undefined);
  useEffect(() => {
    const target = jump.current ??= takeJump(id);
    if (target === undefined) return;
    let live = true;
    const show = (hit: { seconds: number; segmentID?: string } | undefined) => {
      if (!live) return;
      if (!hit) {
        if (typeof target === "object" && target.sourceExpected) setMissingSource(true);
        return;
      }
      player.seek(hit.seconds, false);
      setSource(hit);
      setView("transcript");
    };
    if (typeof target === "number") show({ seconds: target });
    else void readDeadline(client.calls<{ seconds: number; segmentID: string } | undefined>({ op: "followUpSource", id, taskID: target.taskID })).then(show, () => show(undefined));
    return () => { live = false; };
  }, [client, id, player, setView]);

  // MARK: Zusammenfassung
  const summaryID = findMeetingSection(store, id, "summary");
  const summary = summaryID ? summaryBlocks(store, summaryID) : [];
  const notesOnly = (!info || info.status === "ready") && !recordingHere && !processing && !hasRecording && !segments.length && !summary.length;
  const notes = useMemo(() => meetingNotesText(store, id), [store, id, store.revision]);
  const [error, setError] = useState<string>();
  /** Laden der Tondatei: steht am Kopf, der in jedem Reiter zu sehen ist. */
  const [fileError, setFileError] = useState<string>();
  const aiOn = aiEnabled() && host?.summaryAvailable?.() !== false;
  const generate = async () => {
    if (!host || readOnly) return;
    setError(undefined);
    const before = plainText(store.blocks.get(id)?.text);
    try {
      await host.summarize(store, id);
      const failed = host.errorFor(id);
      if (failed) { setError(failed); return; }
      // Trägt die Aufnahme noch den Titel vom Anlegen, bekommt sie einen nach ihrem Inhalt – nie über einen eigenen hinweg.
      const text = meetingSummaryTexts(store, id).join("\n");
      if (!text || !isDefaultTitle(before) || plainText(store.blocks.get(id)?.text) !== before) return;
      const named = cleanTitle(await chatWrite(client, TITLE_SYSTEM, titlePrompt(text), new AbortController().signal).catch(() => ""));
      if (named && plainText(store.blocks.get(id)?.text) === before) await client.calls({ op: "rename", id, title: named, from: before });
    } catch (e) {
      setError(message(e));
    }
  };

  // MARK: Menü
  const [renaming, setRenaming] = useState(false);
  const [fileAction, setFileAction] = useState<"import" | "export">();
  const [confirmTranscription, setConfirmTranscription] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [attendees, setAttendees] = useState<string[]>();
  const remove = async () => {
    if (readOnly) return;
    // Seit die Frage offen steht, kann hier eine Aufnahme begonnen haben (Kurzbefehl, Seite daneben).
    const now = host?.getState();
    if (now?.recording && now.meetingID === id) { client.showNotice("Stop the recording before you delete it."); return; }
    player.pause();
    await runUndoable(client, { op: "call", q: { op: "delete", id } }, `Deleted “${title}”`);
    setDeleting(false);
    onBack();
  };
  const download = async () => {
    setFileError(undefined);
    for (const t of tracks) {
      const r = await client.assetGet(t.asset.id).catch((e: unknown) => ({ ok: false as const, message: message(e) }));
      if (!r.ok) { setFileError(`Couldn’t download the recording. ${r.message}`); return; }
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
    rt.askBased(askPrompt(id));
  };

  const speakers = (info?.speakers ?? []).map((s) => s.name);
  const hasTranscriber = host?.hasTranscriber() ?? false;
  const showTranscript = () => {
    if (!wide) setView("transcript");
    requestAnimationFrame(() => (lines.current?.querySelector<HTMLElement>(".call-line[data-active]") ?? lines.current?.querySelector<HTMLElement>(".call-line"))?.focus());
  };
  useScreenKeys(root, {
    ...(notesOnly ? {} : { ...(wide ? {} : { 1: () => setView("summary") }), 2: showTranscript, "<": () => rate(-1), ">": () => rate(1) }),
    ...(readOnly ? {} : { [ACTION_KEYS.edit]: () => setRenaming(true) }),
    ...(recordingHere || readOnly ? {} : { [ACTION_KEYS.remove]: () => setDeleting(true) }),
  });
  const editAttendees = !readOnly && !attendees ? <BasedButton label="Edit attendees" variant="ghost" onClick={() => setAttendees([...(info?.attendees ?? [])])} /> : null;
  const notePreview = notes ? <p className="call-result call-preview" data-testid="meeting-notes-preview">{notes}</p> : null;
  const connections = <Connected client={client} id={id} title={title} readOnly={readOnly} />;

  const transcribeControl = !recordingHere && !processing && hasRecording && !readOnly && !segments.length
    ? !hasTranscriber
      ? <BasedButton label="Turn on transcription" variant="ghost" onClick={() => onNavigate({ name: "settings", page: "meetings" })} />
      : host?.transcribeNow ? <BasedButton label="Transcribe recording" onClick={() => setConfirmTranscription(true)} /> : null
    : null;
  const summarySection = (
    <section className="call-section call-switched" aria-label="Summary" data-testid="call-summary">
      <h2 className="t-section">Summary</h2>
      {summarizing ? (
        <p className="t-desc" role="status">Generating summary…</p>
      ) : summary.length > 0 ? (
        <>
          <div className="call-summary t-body">{renderSummary(summary, playFrom)}</div>
          {!readOnly && aiOn && host?.hasSummaryEngine() && segments.length > 0 ? <p className="call-note"><BasedButton label="Regenerate summary" variant="ghost" onClick={() => void generate()} /></p> : null}
        </>
      ) : segments.length === 0 ? (
        <p className="t-desc call-note" data-testid="call-no-transcript">
          {recordingHere ? "Once you stop the recording, you can generate a summary from the transcript."
            : processing ? "The transcript is being written. The summary comes after it."
            : !hasRecording ? "Nothing is recorded yet, so there is no transcript or summary."
            : hasTranscriber ? "This recording has no transcript yet."
            : "Set up transcription to turn this recording into text."}
          {transcribeControl}
        </p>
      ) : readOnly ? (
        <p className="t-desc call-note">No summary yet.</p>
      ) : !aiOn ? (
        <p className="t-desc" data-testid="call-no-ai">No summary. Summaries are written by an AI model, and AI is turned off.</p>
      ) : !host?.hasSummaryEngine() ? (
        <ModelState context="summary" ready={false} testID="call-no-engine" onSetup={onNavigate} />
      ) : (
        <p className="call-note"><BasedButton label="Generate summary" onClick={() => void generate()} /></p>
      )}
      {error ? <p className="t-desc" role="alert">{error}</p> : null}
    </section>
  );

  const transcriptSection = (
    <section className="call-transcript call-switched" aria-label="Transcript" data-testid="call-transcript">
      <div className="call-actions">
        <h2 className="t-section">Transcript</h2>
        {segments.length > 0 ? <BasedButton label="Export" ariaLabel="Export transcript" variant="ghost" onClick={() => setFileAction("export")} />
          : !readOnly && !recordingHere && !processing ? <BasedButton label="Import" ariaLabel="Import transcript" variant="ghost" onClick={() => setFileAction("import")} /> : null}
      </div>
      {paragraphs.length === 0 ? (
        <p className="t-desc call-note">
          {processing ? "The transcript is being written…" : recordingHere ? "The transcript appears here while you record." : "No transcript yet."}
          {!wide || summary.length ? transcribeControl : null}
        </p>
      ) : (
        <ul className="call-lines" ref={lines}>
          {paragraphs.map((p, i) => (
            <li key={p.id} className="call-line" data-line={i} data-active={i === active ? "" : undefined} tabIndex={-1}
              // Mit der Maus erscheinen die Kappen erst nach dem Klick: beim Drücken rückten sie „Add task“ unter dem Zeiger weg.
              onFocus={(e) => { if (e.target.matches(":focus-visible")) setFocused(p.id); }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused((cur) => (cur === p.id ? undefined : cur)); }}
              onClick={(e) => {
                if (e.currentTarget.contains(document.activeElement)) setFocused(p.id);
                if (!(e.target as HTMLElement).closest("button") && !window.getSelection()?.toString()) playFrom(p.start);
              }}>
              <strong title={speakerName(info, p.speaker)}>{speakerName(info, p.speaker)}</strong>
              {canCreate && p.segments.some((s) => !s.p && s.t.trim()) ? (
                <BasedButton label="Add task" ariaLabel={`Add task from ${timecode(p.start)}`} variant="ghost" {...(focused === p.id ? { keys: "T" } : {})}
                  onClick={() => {
                    player.pause();
                    setPassage({ speaker: speakerName(info, p.speaker), segments: p.segments.filter((s) => !s.p && s.t.trim()) });
                  }} />
              ) : null}
              <BasedButton label={timecode(p.start)} variant="ghost" {...(focused === p.id ? { keys: "Enter" } : {})} ariaLabel={`${hasRecording ? "Play from" : "Go to"} ${timecode(p.start)}`} onClick={() => playFrom(p.start)} />
              <p>{source?.segmentID && i === active ? p.segments.map((s, idx) => <Fragment key={s.id}>{idx > 0 ? " " : ""}{s.id === source.segmentID ? <strong className="call-source">{s.t}</strong> : s.t}</Fragment>) : p.text}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="call" data-wide={wide && !notesOnly ? "" : undefined} ref={root}>
      <AreaKeys testID="call-keys" hints={[{ keys: "Esc", label: voice ? "all voice notes" : "all meetings" }, ...(hasRecording ? [{ keys: "Space", label: "play or pause" }, { keys: "< / >", label: "speed" }] : []),
        ...(paragraphs.length ? [{ keys: "J / K", label: "move in the transcript" }] : []), ...(readOnly ? [] : [{ keys: ACTION_KEYS.edit, label: "rename" }, { keys: ACTION_KEYS.remove, label: "delete" }])]} />
      <div className="call-top">
        {/* Zurück zu Calls: über den gemeinsamen Seitenkopf (Calendar / Calls / Details) und Esc (13.12.2026). */}
        <span />
        <div className="call-actions">
          {aiOn && (!notesOnly || notes) ? <BasedButton label="Ask Based" keys={ACTION_KEYS.ask} onClick={() => void ask()} /> : null}
          {readOnly && notesOnly ? null : <BasedMenu label="More" align="end" keys={ACTION_KEYS.more} items={[
            ...(!readOnly ? [{ label: "Rename", keys: ACTION_KEYS.edit, onSelect: () => setRenaming(true) }, { label: "Import transcript…", description: "TXT, SRT, VTT or JSON", disabled: recordingHere || processing || summarizing,
              onSelect: () => setFileAction("import") }] : []),
            ...(segments.length ? [{ label: "Export transcript…", description: "Plain text, subtitles or JSON",
              onSelect: () => setFileAction("export") }] : []),
            ...(!notesOnly ? [
              { label: "Open notes", description: "The page this recording is on", keys: "O", onSelect: () => onOpenPage(pageID) },
              { label: "Download recording", onSelect: () => void download(), disabled: !hasRecording },
              { label: "Export as Markdown", description: "Summary and transcript as a file", onSelect: exportMarkdown, disabled: segments.length === 0 && summary.length === 0 },
            ] : []),
            // Sonst nähme das Mikrofon weiter auf, in eine Aufnahme, die im Papierkorb liegt.
            ...(readOnly ? [] : [{}, { label: "Delete", keys: ACTION_KEYS.remove, danger: true, disabled: recordingHere, ...(recordingHere ? { description: "Stop the recording first" } : {}), onSelect: () => setDeleting(true) }]),
          ]} />}
        </div>
      </div>
      <header className="call-head">
        {renaming && !readOnly ? <BasedInlineName label={voice ? "Voice note name" : notesOnly ? "Meeting name" : "Recording name"} value={title} testID="call-rename" onClose={() => setRenaming(false)}
          onSave={(name) => client.calls({ op: "rename", id, title: name })} />
          : <h1 className="t-heading" data-testid="call-title">{title}</h1>}
        <p className="t-desc" data-testid="call-meta">{notesOnly ? (voice ? "Voice note" : "Meeting notes") : [speakers.join(", "), startMs !== undefined ? rangeLabel(startMs, endMs) : importedMs !== undefined ? "Imported " + dateTimeLabel(importedMs) : ""].filter(Boolean).join(" · ") || "Not recorded yet"}</p>
        {fileError ? <p className="t-desc" role="alert">{fileError}</p> : null}
        {transcriptionError ? <p className="t-desc" role="alert">{transcriptionError}</p> : null}
        {missingSource ? <p className="t-desc" role="status">The original passage could not be verified. Review the notes or transcript.</p> : null}
      </header>
      {attendees && !readOnly ? <Attendees client={client} callID={id} initial={attendees} close={() => setAttendees(undefined)} /> : null}

      {recordingHere ? (
        <p className="call-note" role="status" data-testid="call-recording">
          <span className="t-label">{hs?.paused ? "Paused" : "Recording"} · {timecode(hs?.elapsed ?? 0)}</span>
          <BasedButton label="Stop" variant="primary" keys="R" onClick={() => void host?.stop()} />
          <BasedButton label="Open notes" variant="ghost" keys="O" onClick={() => onOpenPage(pageID)} />
          {hs?.warning ? <span className="t-desc" role="status" data-testid="call-warning">{hs.warning}</span> : null}
        </p>
      ) : hasRecording ? (
        <div className="call-player" role="group" aria-label="Recording" data-testid="call-player">
          <BasedButton label={ps.playing ? "Pause" : "Play"} variant="primary" keys="Space" busy={ps.loading} onClick={() => player.toggle()} />
          <BasedButton label="−10 s" ariaLabel="Back 10 seconds" variant="ghost" keys="ArrowLeft" onClick={() => player.skip(-10)} />
          <BasedButton label="+10 s" ariaLabel="Forward 10 seconds" variant="ghost" keys="ArrowRight" onClick={() => player.skip(10)} />
          <input className="call-player-track" type="range" aria-label="Position" min={0} max={Math.max(1, Math.round(total))} step={1} value={Math.min(Math.round(ps.position), Math.round(total))}
            onChange={(e) => player.seek(Number(e.target.value))} />
          <span className="t-meta call-player-time">{timecode(ps.position)} / {timecode(total)}</span>
          <BasedPicker label="Speed" value={String(ps.rate)} defaultValue="1" onChange={(v) => player.setRate(Number(v))} options={RATES.map((r) => ({ id: String(r), label: `${r}×` }))} />
          {ps.error ? <span className="t-desc" role="alert">{ps.error}</span> : null}
        </div>
      ) : notesOnly ? (
        <section className="call-section" aria-label="Notes" data-testid="call-not-recorded">
          {notePreview ?? <p className="t-desc">Add an agenda or take notes. Recording is optional.</p>}
          <p className="call-note">
            <BasedButton label="Open notes" variant="primary" keys="O" onClick={() => onOpenPage(pageID)} />
            {!readOnly && host?.canRecord() && !otherRecording ? <BasedButton label="Start recording" variant="ghost" keys="R" onClick={() => void host.start(store, id, { systemAudio: host.systemAudioByDefault?.() ?? false })} /> : null}
            {editAttendees}
          </p>
          {!readOnly && otherRecording ? (
            <p className="t-desc call-note" data-testid="call-other-recording">Another meeting is being recorded. Stop it before you record this one. <BasedButton label="Show recording" variant="ghost" onClick={() => onNavigate({ name: "call", id: otherRecording })} /></p>
          ) : null}
          {info?.attendees?.length ? <p className="t-desc call-result">Attendees · {info.attendees.join(", ")}</p> : null}
        </section>
      ) : info?.error ? null : (
        <p className="t-desc" data-testid="call-no-recording">This {voice ? "voice note" : "meeting"} has no recording on this device.</p>
      )}
      {/* Der Grund steht am Meeting (unterbrochene Aufnahme, Transkript oder Zusammenfassung fehlgeschlagen), wie im Block auf der Seite. */}
      {!recordingHere && !processing && info?.error && info.error !== error && info.error !== transcriptionError ? <p className="t-desc" role="alert" data-testid="call-error">{info.error}</p>
        : hs?.meetingID === id && hs.error ? <p className="t-desc" role="alert">{hs.error}</p> : null}

      {wide || notesOnly ? null : (
        <BasedSwitcher label="Show" value={view} onChange={(v) => setView(v === "transcript" ? "transcript" : "summary")} items={[{ id: "summary", label: "Summary" }, { id: "transcript", label: "Transcript" }]} />
      )}
      {notesOnly ? connections : <div className="call-body">
        {wide || view === "summary" ? (
          <div className="call-main">
            {summarySection}
            {notePreview ? <section className="call-section" aria-label="Notes"><h2 className="t-section">Notes</h2>{notePreview}</section> : null}
            <section className="call-section" aria-label="Details">
              <h2 className="t-section">Details</h2>
              <dl className="call-details" data-testid="call-details">
                {importedMs !== undefined ? <><dt>Imported</dt><dd>{dateTimeLabel(importedMs)}</dd></> : <>
                  <dt>Started</dt><dd>{startMs !== undefined ? dateTimeLabel(startMs) : "–"}</dd>
                  <dt>Ended</dt><dd>{endMs !== undefined ? dateTimeLabel(endMs) : "–"}</dd>
                </>}
                <dt>Duration</dt><dd>{recordingHere ? "In progress" : total > 0 ? durationLabel(total) : "–"}</dd>
                <dt>Status</dt><dd>{recordingHere ? "In progress" : statusLabel(info?.status ?? "ready")}</dd>
                {info?.attendees?.length ? <><dt>Attendees</dt><dd>{info.attendees.join(", ")}</dd></> : null}
              </dl>
              <p className="call-note">
                <BasedButton label="Open notes" variant="ghost" keys="O" onClick={() => onOpenPage(pageID)} />
                {editAttendees}
              </p>
            </section>
            {connections}
          </div>
        ) : null}
        {wide || view === "transcript" ? transcriptSection : null}
      </div>}

      {passage && !readOnly ? <TranscriptTask client={client} callID={id} passage={passage} close={() => setPassage(undefined)} openTask={onOpenPage} /> : null}
      {fileAction ? <TranscriptDialog store={store} id={id} title={title} action={fileAction} close={() => setFileAction(undefined)}
        imported={() => { setView("transcript"); setTranscriptionError(""); }} /> : null}
      {confirmTranscription ? <BasedConfirm open title="Transcribe this recording?" actionLabel="Transcribe" danger={false}
        description="Based will send the audio to your configured transcription service and save the transcript with the recording. Enabled meeting routines may process the transcript."
        onClose={() => setConfirmTranscription(false)} onConfirm={async () => {
          if (!host?.transcribeNow || readOnly || processing || recordingHere || meetingTranscript(store, id).length) return;
          setTranscriptionError("");
          try {
            await host.transcribeNow(store, id);
            if (meetingTranscript(store, id).length) setView("transcript");
            else setTranscriptionError(host.errorFor(id) ?? "No transcript returned. Check the audio and transcription service.");
          } catch { setTranscriptionError("Couldn’t transcribe the recording. Check the service and try again."); }
        }} /> : null}
      <BasedConfirm open={deleting && !readOnly} onClose={() => setDeleting(false)} title={voice ? "Delete this voice note?" : notesOnly ? "Delete these meeting notes?" : "Delete this recording?"} actionLabel="Delete" onConfirm={remove}
        description={notesOnly ? "If the page contains only this meeting, it goes to Trash. Other content on a shared page stays in place. You can undo this."
          : "The recording, its transcript and its summary go to the Trash with their page. If the page holds other notes, only the recording is removed. You can undo this."} />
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
