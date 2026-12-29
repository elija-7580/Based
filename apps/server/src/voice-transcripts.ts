// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Abnahme Runde 2 (22.12.2026): Der Server gibt einer Sprachnotiz selbst Text und Titel, auch wenn keine App offen
// ist. Bisher dekodierte nur die App (webm vom Handy, m4a von der Uhr) und schickte WAV; blieb das Handy nach der
// Aufnahme zu, kam der Text erst beim nächsten Öffnen. Hier: jede Sprachnotiz (Meeting-Block mit `voiceNote`, genau
// eine Spur „upload“, noch kein Transkript), deren Datei am Server liegt, wird mit ffmpeg dekodiert und mit
// whisper.cpp transkribiert. `replaceTranscript` benennt Notiz und Seite danach nach dem Gesagten.
// Die App darf schneller sein: der Server wartet kurz und lässt ein vorhandenes Transkript immer stehen.
// Dazu einmal beim Start: schon transkribierte Notizen, die noch „Watch recording.m4a“ oder „Voice note — …“ heißen,
// bekommen ihren Namen (nur diese Records, nichts sonst wird umgeschrieben).
import { randomUUID } from "node:crypto";
import {
  dropRepeatedTranscript, isGeneratedVoiceTitle, isTrashed, meetingInfo, meetingTranscript, plainText, renameVoiceNote, replaceTranscript, setMeetingStatus,
  updateMeeting, VOICE_NOTES_PAGE_ID, type WorkspaceStore,
} from "@based/core";
import { getRecord, NOTIFICATION_TYPE, type NotificationData } from "@based/brain";
import type { SqlDatabase } from "@based/sync";
import { ASSET_HASH, type AssetStore } from "./assets.js";
import type { Logger } from "./log.js";
import type { registerTranscribeRoutes } from "./transcribe.js";

export interface VoiceTranscriptOptions {
  assets: AssetStore;
  /** Zählt der Verweis eines Gastes auf die Datei noch nicht (share-assets.ts)? Dann bekommt er auch ihren Text nicht. */
  unproven?: (meeting: string, asset: string) => boolean;
  transcribe: ReturnType<typeof registerTranscribeRoutes> | undefined;
  store: WorkspaceStore;
  db: SqlDatabase;
  log: Logger;
  /** Wie in capture-ideas: ohne Hintergrundarbeit (Tests, angeheftete Agenten) tut der Dienst nichts. */
  background: boolean;
  /** So lange hat eine offene App Vorrang (Standard 20 s). */
  graceMs?: number;
  /** Wartezeit bei fehlendem Modell oder fehlgeschlagener Transkription (Standard 60 s). */
  retryMs?: number;
}

const MAX_TRIES = 3;
const EMPTY = "No speech detected. Check the saved recording before retrying.";
const FAILED = "Transcription failed after three attempts. Check the recording and server model, then retry.";

export function registerVoiceTranscripts(opts: VoiceTranscriptOptions) {
  const { store, db, log } = opts;
  const grace = opts.graceMs ?? 20_000;
  db.exec("CREATE TABLE IF NOT EXISTS server_voice_transcripts (asset TEXT PRIMARY KEY, tries INTEGER NOT NULL, state TEXT NOT NULL)");
  const tried = new Map(db.all("SELECT * FROM server_voice_transcripts").map(r => [String(r.asset), { tries: Number(r.tries), state: String(r.state) }]));
  const note = (asset: string, state: string) => {
    const tries = (tried.get(asset)?.tries ?? 0) + 1;
    tried.set(asset, { tries, state });
    db.run("INSERT OR REPLACE INTO server_voice_transcripts VALUES (?,?,?)", [asset, tries, state]);
    return tries;
  };
  const listeners = new Set<(meeting: string, asset: string) => void>();
  const queue = new Set<string>();
  const waitingForAsset = new Map<string, Set<string>>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let busy = false, stopped = false;

  /** Die eine Aufnahme einer Sprachnotiz ohne Text; sonst `undefined`. */
  function candidate(meeting: string) {
    const block = store.blocks.get(meeting);
    if (block?.type !== "meeting" || block.trashedAt !== undefined) return;
    const info = meetingInfo(store, meeting);
    const track = info?.tracks?.length === 1 ? info.tracks[0] : undefined;
    if (!info?.voiceNote || !track || track.role !== "upload" || !ASSET_HASH.test(track.asset.id)) return;
    const page = store.containingPage(meeting);
    if (!page || isTrashed(store, page) || meetingTranscript(store, meeting).length) return;
    return track.asset.id;
  }

  function failure(meeting: string, asset: string) {
    const result = tried.get(asset);
    if (!result || candidate(meeting) !== asset || opts.unproven?.(meeting, asset)) return;
    if (result.state === "empty") return EMPTY;
    if (result.state === "failed" && result.tries >= MAX_TRIES) return FAILED;
  }

  function report(meeting: string, asset: string) {
    const reason = failure(meeting, asset);
    if (!reason) return;
    if (!meetingInfo(store, meeting)?.error)
      updateMeeting(store, meeting, m => { m.error = reason; }, { name: "Voice transcription failed", undoable: false });
    // A phone error already on the meeting means there may be no store change to wake the Inbox.
    for (const listener of listeners) listener(meeting, asset);
  }

  // A completed phone transcript can arrive after the last server attempt.
  function clearIssue(meeting: string) {
    const message = meetingInfo(store, meeting)?.error;
    if (!store.isReadOnly && (message === EMPTY || message === FAILED) && meetingTranscript(store, meeting, false).length)
      updateMeeting(store, meeting, m => { delete m.error; }, { name: "Voice transcript received", undoable: false });
  }

  async function process(meeting: string) {
    const asset = candidate(meeting);
    if (!asset || store.isReadOnly) return;
    const before = tried.get(asset);
    if (before && (before.state === "done" || before.state === "empty" || before.tries >= MAX_TRIES)) return report(meeting, asset);
    const file = opts.unproven?.(meeting, asset) ? undefined : opts.assets.locate(asset);
    if (!file) {
      // Die Datei kommt nach dem Record: `onAsset` meldet sich.
      const set = waitingForAsset.get(asset) ?? new Set();
      set.add(meeting);
      waitingForAsset.set(asset, set);
      return;
    }
    let lines;
    try {
      const transcribe = await opts.transcribe?.();
      if (stopped || store.isReadOnly || candidate(meeting) !== asset) return;
      if (!transcribe) {
        // Das Modell wird noch eingerichtet. Warten verbraucht keinen Versuch.
        later(meeting, opts.retryMs ?? 60_000);
        return;
      }
      lines = await transcribe({ path: file.path });
    } catch {
      if (stopped || store.isReadOnly || candidate(meeting) !== asset) return;
      const tries = note(asset, "failed");
      log.warning("voice note not transcribed", { tries });
      if (tries < MAX_TRIES) later(meeting, opts.retryMs ?? 60_000);
      else report(meeting, asset);
      return;
    }
    // Inzwischen kann die App ihr Transkript geschrieben oder jemand die Notiz gelöscht haben.
    if (stopped || store.isReadOnly || candidate(meeting) !== asset) return;
    if (!lines.length) { note(asset, "empty"); return report(meeting, asset); }
    store.atomic("Voice note transcript", () => {
      replaceTranscript(store, meeting, lines.map(({ start, end, text }) => ({ id: randomUUID(), s: start, e: end, t: text })), "whisper.cpp");
      updateMeeting(store, meeting, (m) => { delete m.transcribePending; delete m.error; }, { name: "Transcribed", undoable: false });
      if (meetingInfo(store, meeting)?.status !== "done") setMeetingStatus(store, meeting, "done");
    }, { undoable: false });
    note(asset, "done");
    log.info("voice note transcribed", { lines: lines.length });
  }

  async function drain() {
    if (busy) return;
    busy = true;
    try {
      for (const meeting of queue) {
        queue.delete(meeting);
        if (stopped) break;
        try { await process(meeting); }
        catch (e) { log.warning("voice note transcript failed", { message: e instanceof Error ? e.message : String(e) }); }
      }
    } finally { busy = false; }
  }
  function enqueue(meeting: string) {
    if (stopped || !opts.background || !opts.transcribe) return;
    queue.add(meeting);
    if (!busy) queueMicrotask(() => { void drain(); });
  }
  function later(meeting: string, ms: number) {
    if (stopped || !opts.background || !opts.transcribe) return;
    if (ms <= 0) return enqueue(meeting);
    const timer = setTimeout(() => { timers.delete(timer); enqueue(meeting); }, ms);
    timer.unref();
    timers.add(timer);
  }

  /** Sprachnotizen einer Seite prüfen: ohne Text vormerken, mit Text und altem Namen umbenennen. */
  function visit(page: string, delay: number) {
    if (store.blocks.get(page)?.type !== "page" || isTrashed(store, page)) return;
    for (const id of store.children("b:" + page)) {
      if (store.blocks.get(id)?.type !== "meeting") continue;
      if (candidate(id)) later(id, delay);
      else if (!store.isReadOnly && meetingInfo(store, id)?.voiceNote) { clearIssue(id); renameVoiceNote(store, id); }
    }
  }

  /**
   * Beim Start: Seiten aus Eingangsbelegen mit Ton, alles in „Voice notes“ und oberste Seiten, die noch den von
   * Based vergebenen Namen tragen (ältere Notizen der Uhr ohne Beleg). Kein Durchlauf über den ganzen Workspace.
   */
  function recover() {
    if (!opts.background) return;
    const pages = new Set<string>();
    for (const id of store.rootIDs(NOTIFICATION_TYPE)) {
      const data = getRecord<NotificationData>(store, NOTIFICATION_TYPE, id)?.data;
      if (data?.kind === "capture" && data.target?.type === "page" && data.captureFile?.mime?.startsWith("audio/")) pages.add(data.target.id);
    }
    for (const id of store.children("b:" + VOICE_NOTES_PAGE_ID)) pages.add(id);
    for (const id of store.children("w")) {
      const block = store.blocks.get(id);
      if (block?.type === "page" && isGeneratedVoiceTitle(plainText(block.text))) pages.add(id);
    }
    for (const page of pages) visit(page, 0);
  }

  const detach = store.observe(change => {
    if (!opts.background || stopped) return;
    for (const key of change.keys) {
      if (!key.startsWith("block:")) continue;
      const id = key.slice(6), block = store.blocks.get(id);
      if (block?.type === "meeting" && candidate(id)) later(id, grace);
      // Der Text vom Gerät kommt nach dem vom Server an: dieselbe Fassung bleibt nur einmal stehen.
      if (block?.type === "transcript" && block.parent.startsWith("b:")) {
        const meeting = block.parent.slice(2);
        if (meetingInfo(store, meeting)?.voiceNote) queueMicrotask(() => { if (!stopped) { clearIssue(meeting); dropRepeatedTranscript(store, meeting); } });
      }
    }
  });
  recover();

  return {
    failure,
    onFailure(listener: (meeting: string, asset: string) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    retry(meeting: string, asset: string) {
      const reason = failure(meeting, asset);
      if (!reason || stopped || !opts.background || !opts.transcribe || store.isReadOnly) return false;
      db.run("DELETE FROM server_voice_transcripts WHERE asset=?", [asset]);
      tried.delete(asset);
      if (meetingInfo(store, meeting)?.error === reason) updateMeeting(store, meeting, m => { delete m.error; }, { name: "Retry voice transcription", undoable: false });
      enqueue(meeting);
      return true;
    },
    /** Eine Datei ist vollständig am Server angekommen. */
    onAsset(hash: string) {
      const meetings = waitingForAsset.get(hash);
      if (!meetings) return;
      waitingForAsset.delete(hash);
      for (const meeting of meetings) later(meeting, grace);
    },
    stop() {
      stopped = true;
      detach();
      listeners.clear();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
  };
}
