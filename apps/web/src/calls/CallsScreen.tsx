// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Calls“ (Elija 11.12.2026, Aufbau nach Vorbild Macro): alle Aufnahmen – Meetings und Sprachnotizen – in
// einer Liste nach Datum, mit Suche in Titeln und Transkripten. Eine Aufnahme ist ein Meeting-Block; die Zeile führt
// auf ihre Call-Seite (CallScreen.tsx). Lokal: aufgenommen wird auf diesem Gerät, es gibt keine Anrufe über Based.
import { AreaActions } from "../shell/AreaActions.js";
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedEmpty, BasedField, BasedSwitcher } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { timecode } from "@based/core";
import { toggleVoiceNote } from "../inbox/VoiceNote.js";
import { meetingHost } from "../editorSlot.js";
import { Icon } from "../icons.js";
import { useNow } from "../home/hooks.js";
import { routeToHash, type Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { CallListItem, CallSearchHit } from "../worker/calls.js";
import { setJump } from "./jump.js";
import { FILTERS, callRows, countLabel, groupCalls, rowDuration, rowTime, speakersLabel, statusBadge, type CallFilter, type CallRow } from "./model.js";
import { useListKeys } from "../shell/areaKeys.js";
import { useScreenKeys } from "../shell/screenKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { CallsSidebar } from "./CallsSidebar.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import { useAreaSidebarShown } from "../shell/areaSidebar.js";
import "./calls.css";

const SEARCH_DELAY_MS = 150;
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
function CallsScreenContent({ client, state, onNavigate, initialFilter = "all" }: { initialFilter?: CallFilter; client: StoreClient; state: ShellState; onNavigate: (r: Route) => void; onOpenPage: (id: string) => void }) {
  const [calls, setCalls] = useState<CallListItem[]>();
  const filter = initialFilter;
  const setFilter = (value: CallFilter) => {
    if (value !== filter) onNavigate(value === "meetings" ? { name: "meetings" } : value === "voice" ? { name: "calls", voice: true } : { name: "calls" });
  };
  const [query, setQuery] = useState("");
  // Die Leiste des Bereichs zeigt All calls, Meetings, Voice notes; der gleiche Umschalter im Kopf nur, wenn sie fehlt.
  const sideShown = useAreaSidebarShown();
  const [hits, setHits] = useState<{ query: string; hits: CallSearchHit[] }>();
  const [error, setError] = useState<string>();
  const search = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const now = useNow(60_000);
  const revision = useObjectRevision(client);

  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.calls<CallListItem[]>({ op: "list" }).then((c) => { if (live) setCalls(c); }, () => { if (live) setCalls([]); });
    return () => { live = false; };
  }, [client, state.ready, state.titles, state.outline, revision]);

  const q = query.trim();
  useEffect(() => {
    if (!q) return;
    let live = true;
    const timer = setTimeout(() => {
      client.calls<CallSearchHit[]>({ op: "search", query: q }).then((h) => { if (live) setHits({ query: q, hits: h }); }, () => { if (live) setHits({ query: q, hits: [] }); });
    }, SEARCH_DELAY_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [client, q, calls]);

  // ⌘F / Strg+F: ins Suchfeld statt in die Suche des Browsers.
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paneActive]);

  const searching = q !== "";
  const pending = searching && hits?.query !== q;
  const rows = useMemo(() => callRows(calls ?? [], filter, searching ? hits?.hits ?? [] : undefined), [calls, filter, searching, hits]);
  const groups = useMemo(() => groupCalls(rows, now), [rows, now]);

  const open = useCallback((r: CallRow) => {
    if (r.hit?.seconds !== undefined) setJump(r.id, r.hit.seconds);
    onNavigate({ name: "call", id: r.id });
  }, [onNavigate]);

  const create = useCallback(async (voiceNote: boolean, record: boolean) => {
    setError(undefined);
    try {
      const made = await client.calls<{ id: string; pageID: string } | undefined>({ op: "create", voiceNote });
      if (!made) { setError("Could not create the notes. Check your workspace access."); return undefined; }
      onNavigate({ name: "call", id: made.id });
      if (record) await meetingHost()?.startOnPage(made.pageID);
      return made;
    } catch (e) {
      setError(message(e));
      return undefined;
    }
  }, [client, onNavigate]);

  const importFile = useCallback(async (file: File) => {
    setError(undefined);
    try {
      const duration = await audioDuration(file);
      // Vor dem Anlegen prüfen: sonst öffnet sich eine leere Notiz und niemand sagt, dass die Datei nicht lesbar war.
      if (duration <= 0) { setError(`“${file.name}” can’t be read as audio. Choose another file.`); return; }
      const made = await client.calls<{ id: string; pageID: string } | undefined>({ op: "create" });
      if (!made) return;
      const ok = await meetingHost()?.importOnPage(made.pageID, { data: file, mime: file.type || "audio/mpeg", duration, name: file.name });
      if (!ok) {
        await client.calls({ op: "delete", id: made.id });
        setError("The recording could not be saved.");
        return;
      }
      onNavigate({ name: "call", id: made.id });
    } catch (e) {
      setError(message(e));
    }
  }, [client, onNavigate]);

  // j/k und Pfeile wandern durch die Zeilen (shell/areaKeys.ts).
  useListKeys(root, "a.calls-row");
  // F sucht (wie Drive und Calendar), 1–3 wechseln All, Meetings, Voice notes.
  useScreenKeys(root, {
    F: () => { search.current?.focus(); search.current?.select(); },
    ...Object.fromEntries(FILTERS.map((f, i) => [String(i + 1), () => setFilter(f.id)])),
  });

  const canRecord = meetingHost()?.canRecord() ?? false;
  const total = calls?.length ?? 0;
  const meetings = filter === "meetings";
  const searchLabel = meetings ? "Search meetings" : "Search calls";

  return (
    <div className="content" data-testid="calls-screen" data-loaded={calls ? "" : undefined} ref={root} data-arrow-nav="off">
      <AreaKeys testID="calls-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "F", label: "search" }, { keys: "1–3", label: "all, meetings, voice notes" }]} />
      <CallsSidebar client={client} state={state} calls={calls} filter={filter} onFilter={setFilter} onNavigate={onNavigate} />
      <div className="column">
        <AreaActions count={<p className="t-meta area-count" data-head-count="" data-testid="calls-count">{calls ? filter === "all" ? countLabel(total) : String(rows.length) : ""}</p>}
          // Meetings, Calls und Voice notes sind Filter derselben Liste: das Anlegen heißt überall gleich.
          main={{ label: "New meeting", items: [
            { label: "New meeting notes", description: "Start with notes only", onSelect: () => void create(false, false) },
            { label: "Record a meeting", description: "Transcript when you stop, summary when you ask for it", onSelect: () => void create(false, true), disabled: !canRecord },
            { label: "Record a voice note", description: "Capture an idea by talking", onSelect: toggleVoiceNote, disabled: !canRecord },
            { label: "Import a recording", description: "An audio file from your phone or another app", onSelect: () => picker.current?.click() },
          ] }} />
        <div className="calls-bar">
          {sideShown ? null : <BasedSwitcher label="Show" value={filter} onChange={(v) => setFilter(FILTERS.find((f) => f.id === v)?.id ?? "all")} items={[...FILTERS]} />}
          <span className="calls-search">
            <BasedField label={searchLabel} labelHidden type="search" placeholder={searchLabel} value={query} onChange={setQuery} inputRef={search} />
          </span>
        </div>
        <input ref={picker} type="file" accept="audio/*,video/mp4,video/webm" hidden data-testid="calls-file"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}

        {!calls ? (
          <p className="t-desc" aria-busy="true">{meetings ? "Loading meetings…" : "Loading calls…"}</p>
        ) : meetings && !rows.length && !searching ? (
          <BasedEmpty testID="calls-empty" icon={<Icon name="calendar" />} title="No meetings yet"
            description="Start with an agenda or open a calendar event from Home. Recording is optional."
            action={{ label: "New meeting notes", onClick: () => void create(false, false) }} />
        ) : filter === "voice" && !rows.length && !searching && !pending ? (
          <BasedEmpty testID="calls-empty" icon={<Icon name="mic" />} title="No voice notes yet"
            description="Capture an idea by talking. It appears here with its transcript."
            action={canRecord ? { label: "Record a voice note", onClick: toggleVoiceNote } : { label: "Import a recording", onClick: () => picker.current?.click() }} />
        ) : total === 0 ? (
          <BasedEmpty testID="calls-empty" icon={<Icon name="phone" />} title="No calls yet" description="Record a meeting or a voice note and it appears here with its transcript and summary."
            action={canRecord ? { label: "Record a meeting", onClick: () => void create(false, true) } : { label: "Import a recording", onClick: () => picker.current?.click() }} />
        ) : rows.length === 0 && !pending ? (
          <p className="t-desc calls-empty" data-testid="calls-none">
            {searching ? <>No {meetings ? "meetings" : "calls"} match “{q}”. The search looks at names and transcripts.</> : "No meetings yet."}{" "}
            {searching ? <BasedButton label="Clear search" variant="ghost" onClick={() => setQuery("")} /> : <BasedButton label="Show all calls" variant="ghost" onClick={() => setFilter("all")} />}
          </p>
        ) : (
          <div className="calls-list" data-testid="calls-list" aria-busy={pending || undefined}>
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
                            <strong>{r.title}</strong>
                            {r.hit?.snippet ? (
                              <span className="t-desc" data-testid="calls-hit">{r.hit.speaker ? r.hit.speaker + " · " : ""}{timecode(r.hit.seconds ?? 0)} · {r.hit.snippet}</span>
                            ) : r.summary ? <span className="t-desc">{r.summary}</span> : null}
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
