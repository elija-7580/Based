// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Der MeetingHost, den Shell und Editor sehen, solange der eigentliche (host.ts: Rekorder, Engine, Meeting-Operationen)
// noch nicht geladen ist. Geladen wird er mit der ersten Seite, im Leerlauf nach dem Start oder mit dem ersten Aufruf,
// der ihn braucht; bis dahin läuft keine Aufnahme, und der Zustand ist leer.
import type { MeetingHostState } from "@based/editor";
import { AI_OPTION } from "../shell/ai.js";
import type { StoreClient } from "../worker/client.js";
import { canCaptureSystemAudio, canRecordAudio } from "./capture.js";
import type { MeetingTestHooks, WebMeetingHost } from "./host.js";

const IDLE: MeetingHostState = {
  meetingID: undefined, recording: false, paused: false, elapsed: 0, roles: [], processing: [], summarizing: [], error: undefined, warning: undefined, playback: undefined,
};

export interface LazyMeetingHost extends WebMeetingHost {
  /** Den eigentlichen Host laden (holt dabei auch abgerissene Aufnahmen und wartende Transkripte nach). */
  preload(): Promise<void>;
}

export function lazyMeetingHost(client: StoreClient): LazyMeetingHost {
  let real: WebMeetingHost | undefined;
  let loading: Promise<WebMeetingHost> | undefined;
  const listeners = new Set<() => void>();
  const notify = () => { for (const fn of listeners) fn(); };
  const load = () => (loading ??= import("./host.js").then((m) => {
    real = m.createMeetingHost(client);
    real.subscribe(notify);
    notify();
    return real;
  }, (e: unknown) => { loading = undefined; throw e; }));
  // Kommt „Stop“, während der Host noch lädt, beginnt danach nichts mehr.
  let stops = 0, silences = 0;
  const unlessStopped = async <T>(run: (h: WebMeetingHost) => Promise<T>): Promise<T | undefined> => {
    const at = stops, host = await load();
    return at === stops ? run(host) : undefined;
  };
  const preload = () => load().then(() => undefined, () => undefined);
  // Haken der E2E-Tests; `createMeetingHost` ersetzt sie durch die eigentlichen.
  const later = async <T>(run: (hooks: MeetingTestHooks) => T): Promise<Awaited<T>> => {
    await load();
    return await run((globalThis as unknown as { __basedMeeting: MeetingTestHooks }).__basedMeeting);
  };
  (globalThis as { __basedMeeting?: MeetingTestHooks }).__basedMeeting = {
    useTranscriber: (lines) => void later((h) => h.useTranscriber(lines)),
    useSummaryScript: (steps) => void later((h) => h.useSummaryScript(steps)),
    usePower: (battery) => later((h) => h.usePower(battery)),
  };
  return {
    preload,
    getState: () => real?.getState() ?? IDLE,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    recordingPage: () => real?.recordingPage(),
    canRecord: canRecordAudio,
    canCaptureSystemAudio,
    systemAudioByDefault: () => real?.systemAudioByDefault?.() ?? false,
    hasTranscriber: () => { if (!real) void preload(); return real?.hasTranscriber() ?? false; },
    hasSummaryEngine: () => real?.hasSummaryEngine() ?? false,
    summaryAvailable: () => real?.summaryAvailable?.() ?? AI_OPTION,
    errorFor: (id) => real?.errorFor(id),
    start: async (store, meetingID, opts) => { await unlessStopped((h) => h.start(store, meetingID, opts)); },
    startOnPage: async (pageID) => (await unlessStopped((h) => h.startOnPage(pageID))) ?? false,
    finishVoiceNote: async (pageID, assetID) => (await load()).finishVoiceNote(pageID, assetID),
    importOnPage: async (pageID, file) => (await load()).importOnPage(pageID, file),
    pause: () => real?.pause(),
    resume: () => real?.resume(),
    stop: async () => { stops++; await real?.stop(); },
    summarize: async (store, meetingID) => (await load()).summarize(store, meetingID),
    transcribeNow: async (store, meetingID) => (await load()).transcribeNow?.(store, meetingID),
    saveAgain: async (id) => { await real?.saveAgain?.(id); },
    downloadUnsaved: async (id) => { await real?.downloadUnsaved?.(id); },
    pendingReason: () => real?.pendingReason?.() ?? "comes later",
    play: (store, meetingID, seconds) => { const at = silences; void load().then((h) => { if (at === silences) h.play(store, meetingID, seconds); }, () => undefined); },
    stopPlayback: () => { silences++; real?.stopPlayback(); },
  };
}
