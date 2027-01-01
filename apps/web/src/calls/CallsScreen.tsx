// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Meetings“ (bis 25.12.2026 „Calls“; Elija 11.12.2026, Aufbau nach Vorbild Macro): Meetings und Sprachnotizen,
// je eine Liste nach Datum, mit Suche in Titeln und Transkripten. Eine Aufnahme ist ein Meeting-Block; die Zeile führt
// auf ihre Call-Seite (CallScreen.tsx). Lokal: aufgenommen wird auf diesem Gerät, es gibt keine Anrufe über Based.
import { EmptyDesk } from "../screens/Desk.js";
import { AreaActions } from "../shell/AreaActions.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedEmpty, BasedToolbar, BasedField } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { timecode } from "@based/core";
import { toggleVoiceNote } from "../inbox/VoiceNote.js";
import { meetingHost } from "../editorSlot.js";
import { Icon } from "../icons.js";
import { useNow } from "../home/hooks.js";
import { routeToHash, type Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { CallListItem, CallSearchHit } from "../worker/calls.js";
import { setJump } from "./jump.js";
import { setCallKind } from "./kind.js";
import { FILTERS, callRows, countLabel, groupCalls, listRoute, matchesFilter, rowDuration, rowTime, speakersLabel, statusBadge, type CallFilter, type CallRow } from "./model.js";
import { useListKeys } from "../shell/areaKeys.js";
import { useScreenKeys } from "../shell/screenKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { CallsSidebar } from "./CallsSidebar.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import "./calls.css";

const SEARCH_DELAY_MS = 150;
const NOT_CREATED = "Could not create the notes. Check your workspace access.";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Länge einer Audiodatei in Sekunden (0, wenn der Browser sie nicht lesen kann). */
function audioDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = new Audio();
    const done = (s: number) => { clearTimeout(limit); URL.revokeObjectURL(url); resolve(Number.isFinite(s) ? s : 0); };
    const limit = setTimeout(() => done(0), 15_000);
    el.addEventListener("loadedmetadata", () => {
      if (el.duration !== Infinity) { done(el.duration); return; }
      // Aufnahmen aus dem Browser (WebM, auch die eigenen aus „Download recording“) nennen ihre Länge erst am Ende.
      el.addEventListener("durationchange", () => { if (Number.isFinite(el.duration)) done(el.duration); });
      el.currentTime = Number.MAX_SAFE_INTEGER;
    }, { once: true });
    el.addEventListener("error", () => done(0), { once: true });
    el.src = url;
  });
}

export const CallsScreen = guarded("CallsScreen", CallsScreenContent);
function CallsScreenContent({ client, state, onNavigate, initialFilter = "meetings" }: { initialFilter?: CallFilter; client: StoreClient; state: ShellState; onNavigate: (r: Route) => void; onOpenPage: (id: string) => void }) {
  const [calls, setCalls] = useState<CallListItem[]>();
  const filter = initialFilter;
  const setFilter = (value: CallFilter) => {
    if (value !== filter) onNavigate(listRoute(value));
  };
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<{ query: string; hits: CallSearchHit[]; failed?: boolean }>();
  /** Die Liste ließ sich nicht laden: das ist keine leere Liste. */
  const [listFailed, setListFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string>();
  /** „Record“, während schon etwas aufnimmt: führt zu dieser Aufnahme. */
  const [busyWith, setBusyWith] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const now = useNow(60_000);
  const revision = useObjectRevision(client);

  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.calls<CallListItem[]>({ op: "list" }).then((c) => { if (live) { setCalls(c); setListFailed(false); } }, () => { if (live) setListFailed(true); });
    return () => { live = false; };
  }, [client, state.ready, state.titles, state.outline, revision, attempt]);

  const q = query.trim();
  useEffect(() => {
    if (!q) return;
    let live = true;
    const timer = setTimeout(() => {
      client.calls<CallSearchHit[]>({ op: "search", query: q }).then((h) => { if (live) setHits({ query: q, hits: h }); }, () => { if (live) setHits({ query: q, hits: [], failed: true }); });
    }, SEARCH_DELAY_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [client, q, calls, attempt]);

  const searching = q !== "";
  const pending = searching && hits?.query !== q;
  const failed = listFailed || (searching && !pending && hits?.failed === true);
  const rows = useMemo(() => callRows(calls ?? [], filter, searching ? hits?.hits ?? [] : undefined), [calls, filter, searching, hits]);
  const groups = useMemo(() => groupCalls(rows, now), [rows, now]);

  const open = useCallback((r: CallRow) => {
    if (r.hit?.seconds !== undefined) setJump(r.id, r.hit.seconds);
    setCallKind(r.id, r.kind);
    onNavigate({ name: "call", id: r.id });
  }, [onNavigate]);

  // Wer inzwischen woanders ist, wird nicht zurückgeholt, und es geht kein Mikrofon mehr an.
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // Doppelt geklickt, während die erste Notiz noch entsteht: es bleibt bei einer.
  const creating = useRef(false);
  const create = useCallback(async (voiceNote: boolean, record: boolean) => {
    if (creating.current) return undefined;
    setError(undefined);
    setBusyWith(undefined);
    // Aufnehmen geht nur einmal zugleich. Vor dem Anlegen, sonst bliebe eine leere Notiz ohne Aufnahme zurück.
    const running = record ? meetingHost()?.getState() : undefined;
    if (running?.recording && running.meetingID) { setBusyWith(running.meetingID); return undefined; }
    creating.current = true;
    try {
      const made = await client.calls<{ id: string; pageID: string } | undefined>({ op: "create", voiceNote });
      if (!made) { setError(NOT_CREATED); return undefined; }
      if (!here.current) return made;
      onNavigate({ name: "call", id: made.id });
      // Warum es nicht losging (kein Mikrofon, gesperrt), steht am Meeting; ohne Grund sagt es der Hinweis.
      if (record && (await meetingHost()?.startOnPage(made.pageID)) === false && !meetingHost()?.errorFor(made.id)) client.showNotice("The recording didn’t start. Choose Start recording to try again.");
      return made;
    } catch (e) {
      setError(message(e));
      return undefined;
    } finally { creating.current = false; }
  }, [client, onNavigate]);

  const importFile = useCallback(async (file: File) => {
    setError(undefined);
    try {
      const duration = await audioDuration(file);
      // Vor dem Anlegen prüfen: sonst öffnet sich eine leere Notiz und niemand sagt, dass die Datei nicht lesbar war.
      if (duration <= 0) { setError(`“${file.name}” can’t be read as audio. Choose another file.`); return; }
      const made = await client.calls<{ id: string; pageID: string } | undefined>({ op: "create" });
      if (!made) { setError(NOT_CREATED); return; }
      const ok = await meetingHost()?.importOnPage(made.pageID, { data: file, mime: file.type || "audio/mpeg", duration, name: file.name });
      if (!ok) {
        await client.calls({ op: "delete", id: made.id });
        setError("The recording could not be saved.");
        return;
      }
      if (here.current) onNavigate({ name: "call", id: made.id });
    } catch (e) {
      setError(message(e));
    }
  }, [client, onNavigate]);

  // j/k und Pfeile wandern durch die Zeilen (shell/areaKeys.ts).
  useListKeys(root, "a.calls-row");
  // 1 und 2 wechseln Meetings, Voice notes.
  useScreenKeys(root, Object.fromEntries(FILTERS.map((f, i) => [String(i + 1), () => setFilter(f.id)])));

  const readOnly = state.status.state === "readonly";
  const canRecord = meetingHost()?.canRecord() ?? false;
  const meetings = filter === "meetings";
  // Treffer nur in der anderen Liste: die Suche sagt es und führt hin, statt „nichts“ zu melden.
  const other: CallFilter = meetings ? "voice" : "meetings";
  const elsewhere = searching && !pending && !rows.length ? callRows(calls ?? [], other, hits?.hits ?? []).length : 0;
  const searchLabel = meetings ? "Search meetings" : "Search voice notes";

  const newMeeting = [
    { label: "New meeting notes", description: "Start with notes only", onSelect: () => void create(false, false) },
    { label: "Record a meeting", description: "Transcript when you stop, summary when you ask for it", onSelect: () => void create(false, true), disabled: !canRecord },
  ];
  const recordVoice = { label: "Record a voice note", description: "Capture an idea by talking", onSelect: toggleVoiceNote, disabled: !canRecord };
  const importFileItem = { label: "Import a recording", description: "An audio file from your phone or another app", onSelect: () => picker.current?.click() };

  return (
    <div className="content" data-testid="calls-screen" data-loaded={calls ? "" : undefined} ref={root} data-arrow-nav="off">
      <AreaKeys testID="calls-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: ACTION_KEYS.search, label: "search" }, { keys: "1 / 2", label: "meetings, voice notes" }]} />
      <CallsSidebar client={client} state={state} calls={calls ?? []} onNavigate={onNavigate} />
      <div className="column">
        <AreaActions count={<p className="t-meta area-count" data-head-count="" data-testid="calls-count">{calls ? countLabel((calls ?? []).filter((c) => matchesFilter(c, filter)).length, filter) : ""}</p>}
          // Die Hauptaktion legt an, was die Liste zeigt; das andere steht daneben im Menü (25.12.2026).
          main={readOnly ? undefined : meetings ? { label: "New meeting", items: [...newMeeting, recordVoice, importFileItem] }
            : canRecord ? { label: "Record", icon: <Icon name="mic" size={16} />, onClick: toggleVoiceNote }
            : { label: "Import a recording", onClick: () => picker.current?.click() }}
          more={readOnly || meetings ? undefined : canRecord ? [importFileItem, ...newMeeting] : newMeeting} />
        <BasedToolbar label="Recordings tools" className="based-tools calls-bar">
          {/* Meetings und Voice notes wählt man in der Spalte oder, ohne sie, im Umschalter des Kopfs (AreaTopbar): nur einmal. */}
          <span className="based-tools-search calls-search">
            <BasedField label={searchLabel} labelHidden type="search" placeholder={searchLabel} value={query} onChange={setQuery} />
          </span>
        </BasedToolbar>
        <input ref={picker} type="file" accept="audio/*,video/mp4,video/webm" hidden data-testid="calls-file"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
        {busyWith ? (
          <p className="t-desc calls-empty" role="alert">Another meeting is being recorded. Stop it before you record a new one.{" "}
            <BasedButton label="Show recording" variant="ghost" onClick={() => onNavigate({ name: "call", id: busyWith })} />
          </p>
        ) : null}
        {failed ? (
          <p className="t-desc calls-empty" role="alert" data-testid="calls-failed">{listFailed ? `Couldn’t load your ${meetings ? "meetings" : "voice notes"}.` : `Couldn’t search your ${meetings ? "meetings" : "voice notes"}.`}{" "}
            <BasedButton label="Retry" variant="ghost" onClick={() => setAttempt((n) => n + 1)} />
          </p>
        ) : null}

        {failed && !rows.length ? null : !calls ? (
          <p className="t-desc" aria-busy="true">{meetings ? "Loading meetings…" : "Loading voice notes…"}</p>
        ) : meetings && !rows.length && !searching && !pending ? (
          <BasedEmpty testID="calls-empty" figure={<EmptyDesk area="meetings" />} title="No meetings yet"
            description="Start with an agenda or open a calendar event from Home. Recording is optional."
            {...(readOnly ? {} : { action: { label: "New meeting notes", onClick: () => void create(false, false) } })} />
        ) : !rows.length && !searching && !pending ? (
          <BasedEmpty testID="calls-empty" figure={<EmptyDesk area="meetings" />} title="No voice notes yet"
            description="Capture an idea by talking. It appears here with its transcript."
            {...(readOnly ? {} : { action: canRecord ? { label: "Record a voice note", onClick: toggleVoiceNote } : { label: "Import a recording", onClick: () => picker.current?.click() } })} />
        ) : rows.length === 0 && !pending ? (
          <p className="t-desc calls-empty" data-testid="calls-none">
            No {meetings ? "meetings" : "voice notes"} match “{q}”. The search looks at names, notes, summaries and transcripts.{" "}
            {elsewhere ? <BasedButton label={`Show ${countLabel(elsewhere, other)}`} variant="ghost" onClick={() => setFilter(other)} /> : null}
            <BasedButton label="Clear search" variant="ghost" onClick={() => setQuery("")} />
          </p>
        ) : (
          // Bis die Antwort da ist, gehören die Zeilen noch zur vorigen Suche: sie lassen sich so lange nicht öffnen.
          <div className="calls-list" data-testid="calls-list" aria-busy={pending || undefined} inert={pending}>
            {pending && !rows.length ? <p className="t-desc">Searching…</p> : null}
            {groups.map((g) => (
              <section key={g.bucket} className="calls-group" aria-label={g.bucket}>
                <h2 className="t-meta calls-group-title">{g.bucket}</h2>
                <ul className="group lines">
                  {g.rows.map((r) => {
                    const badge = statusBadge(r.status);
                    const duration = rowDuration(r);
                    const speakers = speakersLabel(r.speakers.length);
                    return (
                      <li key={r.id}>
                        <a className="row calls-row" href={"#" + routeToHash({ name: "call", id: r.id })} data-testid="calls-row"
                          onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); open(r); }}>
                          <span className="tile"><Icon name={r.kind === "voiceNote" ? "mic" : "phone"} /></span>
                          <span className="grow calls-text">
                            <strong title={r.title}>{r.title}</strong>
                            {r.hit?.snippet ? (
                              <span className="t-desc" data-testid="calls-hit">{r.hit.seconds === undefined ? null : <>{r.hit.speaker ? r.hit.speaker + " · " : ""}{timecode(r.hit.seconds)} · </>}{r.hit.snippet}</span>
                            ) : r.summary ? <span className="t-desc" title={r.summary}>{r.summary}</span> : null}
                          </span>
                          {badge ? <span className="calls-badge" data-status={r.status}>{badge}</span> : null}
                          <span className="t-meta calls-meta">{[speakers, duration, rowTime(r.atMs, g.bucket)].filter(Boolean).join(" · ")}</span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
