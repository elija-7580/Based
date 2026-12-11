// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Calls“ (Elija 11.12.2026, Aufbau nach Vorbild Macro): alle Aufnahmen – Meetings und Sprachnotizen – in
// einer Liste nach Datum, mit Suche in Titeln und Transkripten. Eine Aufnahme ist ein Meeting-Block; die Zeile führt
// auf ihre Call-Seite (CallScreen.tsx). Lokal: aufgenommen wird auf diesem Gerät, es gibt keine Anrufe über Based.
import { BasedButton, BasedField, BasedMenu, BasedSwitcher } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { timecode } from "@based/core";
import { meetingHost } from "../editorSlot.js";
import { Icon } from "../icons.js";
import { useNow } from "../home/hooks.js";
import { routeToHash, type Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { CallListItem, CallSearchHit } from "../worker/calls.js";
import { setJump } from "./jump.js";
import { FILTERS, callRows, countLabel, groupCalls, rowDuration, rowTime, speakersLabel, statusBadge, type CallFilter, type CallRow } from "./model.js";
import "./calls.css";

const SEARCH_DELAY_MS = 150;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Länge einer Audiodatei in Sekunden (0, wenn der Browser sie nicht lesen kann). */
function audioDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = new Audio();
    const done = (s: number) => { URL.revokeObjectURL(url); resolve(Number.isFinite(s) ? s : 0); };
    el.addEventListener("loadedmetadata", () => done(el.duration), { once: true });
    el.addEventListener("error", () => done(0), { once: true });
    el.src = url;
  });
}

export function CallsScreen({ client, state, onNavigate }: { client: StoreClient; state: ShellState; onNavigate: (r: Route) => void; onOpenPage: (id: string) => void }) {
  const [calls, setCalls] = useState<CallListItem[]>();
  const [filter, setFilter] = useState<CallFilter>("all");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<{ query: string; hits: CallSearchHit[] }>();
  const [error, setError] = useState<string>();
  const search = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const now = useNow(60_000);

  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.calls<CallListItem[]>({ op: "list" }).then((c) => { if (live) setCalls(c); }, () => { if (live) setCalls([]); });
    return () => { live = false; };
  }, [client, state.ready, state.titles, state.outline]);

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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
      if (!made) return undefined;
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
      const made = await client.calls<{ id: string; pageID: string } | undefined>({ op: "create" });
      if (!made) return;
      const ok = await meetingHost()?.importOnPage(made.pageID, { data: file, mime: file.type || "audio/mpeg", duration, name: file.name });
      if (!ok) setError("The recording could not be saved.");
      onNavigate({ name: "call", id: made.id });
    } catch (e) {
      setError(message(e));
    }
  }, [client, onNavigate]);

  // j/k und Pfeile wandern durch die Zeilen (der Fokus liegt auf der Zeile, Enter öffnet sie als Link).
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const target = e.target as HTMLElement;
    const typing = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const down = e.key === "ArrowDown" || (!typing && e.key === "j");
    const up = e.key === "ArrowUp" || (!typing && e.key === "k");
    const edge = !typing && (e.key === "Home" || e.key === "End");
    if (!down && !up && !edge) return;
    const links = [...(root.current?.querySelectorAll<HTMLAnchorElement>("a.calls-row") ?? [])];
    if (links.length === 0) return;
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : at < 0 ? 0 : Math.max(0, Math.min(links.length - 1, at + (down ? 1 : -1)));
    e.preventDefault();
    links[next]!.focus();
    links[next]!.scrollIntoView({ block: "nearest" });
  };

  const canRecord = meetingHost()?.canRecord() ?? false;
  const total = calls?.length ?? 0;

  return (
    <div className="content" data-testid="calls-screen" data-loaded={calls ? "" : undefined} ref={root} onKeyDown={onKeyDown}>
      <div className="column">
        <header className="trash-head">
          <div className="trash-title">
            <h1 className="t-heading">Calls</h1>
            <p className="t-meta" data-head-count="" data-testid="calls-count">{calls ? countLabel(total) : ""}</p>
          </div>
          <BasedMenu label="New call" variant="primary" align="end" items={[
            { label: "Record a meeting", description: "Transcript and summary when you stop", onSelect: () => void create(false, true), disabled: !canRecord },
            { label: "Record a voice note", description: "Capture an idea by talking", onSelect: () => void create(true, true), disabled: !canRecord },
            { label: "Import a recording", description: "An audio file from your phone or another app", onSelect: () => picker.current?.click() },
          ]} />
        </header>
        <div className="calls-bar">
          <BasedSwitcher label="Show" value={filter} onChange={(v) => setFilter(FILTERS.find((f) => f.id === v)?.id ?? "all")} items={[...FILTERS]} />
          <span className="calls-search">
            <BasedField label="Search calls" labelHidden type="search" placeholder="Search calls" value={query} onChange={setQuery} inputRef={search} />
          </span>
        </div>
        <input ref={picker} type="file" accept="audio/*,video/mp4,video/webm" hidden data-testid="calls-file"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
        {error ? <p className="t-desc" role="alert">{error}</p> : null}

        {!calls ? (
          <p className="t-desc" aria-busy="true">Loading calls…</p>
        ) : total === 0 ? (
          <p className="t-desc calls-empty" data-testid="calls-empty">
            No calls yet. Record a meeting or a voice note and it appears here with its transcript and summary.{" "}
            {canRecord ? <BasedButton label="Record a meeting" variant="ghost" onClick={() => void create(false, true)} /> : <BasedButton label="Import a recording" variant="ghost" onClick={() => picker.current?.click()} />}
          </p>
        ) : rows.length === 0 && !pending ? (
          <p className="t-desc calls-empty" data-testid="calls-none">
            {searching ? <>No calls match “{q}”. The search looks at names and transcripts.</> : filter === "voice" ? "No voice notes yet." : "No meetings yet."}{" "}
            {searching ? <BasedButton label="Clear search" variant="ghost" onClick={() => setQuery("")} /> : <BasedButton label="Show all calls" variant="ghost" onClick={() => setFilter("all")} />}
          </p>
        ) : (
          <div className="calls-list" data-testid="calls-list" aria-busy={pending || undefined}>
            {groups.map((g) => (
              <section key={g.bucket} className="calls-group" aria-label={g.bucket}>
                <h2 className="t-meta calls-group-title">{g.bucket}</h2>
                <ul className="group">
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
