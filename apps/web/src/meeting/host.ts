// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-226: MeetingHost der Web-App – MeetingRecorder (@based/brain) mit Browser-Aufnahme, Asset-Speicher (BSD-78),
// Wiedergabe und der Engine aus Einstellungen → Models. Eine Transkription gibt es hier (noch) nicht: die
// Swift-App transkribiert auf dem Gerät (Parakeet); ein Anbieter-Format für Audio gibt es in der Vorlage nicht.
// Tests/E2E setzen über `globalThis.__basedMeeting` einen festen Transcriber und eine ScriptedEngine ein.
// BSD-595: Unterpfade statt "@based/brain" – der ganze Einstieg zöge Anbieter und Agenten-Werkzeuge in den Start-Chunk.
import { FixedTranscriber, MEETING_SUMMARY_SYSTEM, MeetingRecorder, MIC_HINT_MAC, type CapturedTrack, type FixedLine, type Transcriber } from "@based/brain/meeting";
import { ScriptedEngine, type ChatEngine, type ScriptStep } from "@based/brain/engine";
import { meetingInfo, meetingTranscript, nameImportedMeeting, updateMeeting, type WorkspaceStore } from "@based/core";
import type { MeetingHost, MeetingHostState } from "@based/editor";
import type { AiConfig } from "../chat/aiConfig.js";
import type { PageReplica, StoreClient } from "../worker/client.js";
import { canCaptureSystemAudio, canRecordAudio, startBrowserCapture } from "./capture.js";
import { nativeSystemAudioReady, probeNativeSystemAudio } from "./nativeSystemAudio.js";
import { isTauri } from "../desktop.js";
import { AI_OPTION } from "../shell/ai.js";
import { MeetingPlayer, soundBlob } from "./player.js";
import { onBattery, watchPower } from "./power.js";
import { activeMeetings, deviceNode, meetingTranscribePref, pendingTranscripts, syncConfig } from "../shell/storage.js";
import { isGuest } from "../shell/guest.js";
import { download } from "../shell/download.js";
import { discardRecording, journaledMeetings, offerAsVoiceNote, recoverMeetingTracks, type RecoveredTrack } from "../capture/recordingJournal.js";
import { onTranscriptionChanged, serverWhisper, whisperReady, type ServerAccess } from "./whisper.js";
import { transcriptionServers, type TranscriptionServer } from "./servers.js";
import { holdMeeting, recoverMeetings, restoreTracks, settleInterrupted, tapeCapture, type Tapes } from "./interrupted.js";
import { localServer } from "../desktop/localServer.js";

export interface MeetingTestHooks {
  /** Fester Transcriber (Zeilen mit Zeiten in Sekunden ab Aufnahmebeginn); `undefined` = keiner. */
  useTranscriber(lines: FixedLine[] | undefined): void;
  /** Zusammenfassung nach Skript statt über das eingerichtete Modell. */
  useSummaryScript(steps: ScriptStep[] | undefined): void;
  /** Akku-Zustand vortäuschen (`undefined` = echter Zustand) und die Warteschlange prüfen. */
  usePower(battery: boolean | undefined): Promise<void>;
}

/** BSD-281: dazu die Seite der laufenden Aufnahme (Pille oben in der Seitenleiste). */
export interface WebMeetingHost extends MeetingHost {
  recordingPage(): string | undefined;
  /** Finalize a saved voice note using the same battery and transcription policy as a meeting. */
  finishVoiceNote(pageID: string, assetID: string): Promise<void>;
  /** Feedback 18. 11. (Meeting erkannt → „Start transcribing“): Aufnahme im ersten Meeting-Block der Seite starten. */
  startOnPage(pageID: string): Promise<boolean>;
  /**
   * Apple Watch (apps/watch): eine fertige Aufnahme als Spur „upload“ in den ersten Meeting-Block der Seite legen.
   * `false`, wenn die Seite keinen Meeting-Block hat oder die Aufnahme nicht gespeichert werden konnte.
   */
  importOnPage(pageID: string, file: { data: Blob; mime: string; duration: number; name: string }): Promise<boolean>;
}

export function createMeetingHost(client: StoreClient): WebMeetingHost {
  let transcriber: Transcriber | undefined;
  // BSD-231 Teil 3c: whisper.cpp auf dem verbundenen based-server, wenn er es anbietet (Test-Transcriber geht vor).
  let serverTranscriber: Transcriber | undefined;
  /** Der Server hinter `serverTranscriber`. */
  let servedBy: TranscriptionServer | undefined;
  let probedFor = "";
  // Feedback 17. 11.: auch der lokale Server der Mac-App (zuerst), nicht nur der verbundene; der erste, der bereit ist.
  // Wer schon fragt, wird mit erwartet: ein Import gleich nach dem Start bekäme sonst nie ein Transkript. Ein Server, der
  // gerade nicht bereit war, wird nach einer halben Minute wieder gefragt.
  let probing: Promise<void> | undefined;
  /** Zählt die Anfragen: nur die jüngste stellt den Transkribierer ein, auch wenn eine ältere später antwortet. */
  let round = 0;
  let probedAt = 0;
  const probeServer = (force = false): Promise<void> => {
    if (probing && !force) return probing;
    const mine = probe(force).finally(() => { if (probing === mine) probing = undefined; });
    return (probing = mine);
  };
  const sameServer = (a: ServerAccess, b: ServerAccess) => a.url === b.url && a.token === b.token;
  const forget = () => { serverTranscriber = undefined; servedBy = undefined; notify(); };
  // Server gewechselt oder getrennt, auch mitten in der Aufnahme: der bisherige hört sofort auf, nicht erst, wenn der neue
  // geantwortet hat. Der lokale Server der Mac-App ist davon nicht betroffen.
  syncConfig.subscribe(() => {
    const now = syncConfig.get();
    if (servedBy && !servedBy.local && !(now && sameServer(now, servedBy))) forget();
    // Eine Anfrage, die noch läuft, gilt der vorigen Verbindung: sie darf nichts mehr einstellen.
    else if (!probing) return;
    void probeServer(true);
  });
  const probe = async (force: boolean): Promise<void> => {
    const mine = ++round;
    const servers = await transcriptionServers();
    if (mine !== round) return probing; // inzwischen neu gefragt: wer hier wartet, wartet auf die neue Antwort
    const key = servers.map((s) => `${s.url}\n${s.token}`).join("\n\n");
    if (!force && key === probedFor && (serverTranscriber || !servers.length || Date.now() - probedAt < 30_000)) return;
    probedFor = key;
    probedAt = Date.now();
    // Ein Server, den es in den Einstellungen nicht mehr gibt, bekommt ab sofort keinen Ton mehr; ob der neue bereit
    // ist, zeigt sich erst gleich (oder nie, wenn er nicht antwortet).
    if (servedBy && !servers.some((s) => sameServer(s, servedBy!))) forget();
    let found: TranscriptionServer | undefined;
    for (const s of servers) if (await whisperReady(s)) { found = s; break; }
    if (mine !== round) return probing;
    serverTranscriber = found ? serverWhisper(found) : undefined;
    servedBy = found;
    notify();
    if (found) void drain();
  };
  // Modell geladen/entfernt (Einstellungen) oder lokaler Server gestartet/gestoppt → neu fragen.
  onTranscriptionChanged(() => void probeServer(true));
  if (isTauri()) localServer().subscribe(() => void probeServer());
  const activeTranscriber = () => transcriber ?? serverTranscriber;
  let script: ScriptStep[] | undefined;
  const urls = new Map<string, string>();
  const listeners = new Set<() => void>();
  let cached: MeetingHostState | undefined;
  const notify = () => {
    cached = undefined;
    for (const fn of listeners) fn();
  };
  // BSD-595: Modelle und Anbieter erst laden, wenn der Build AI anbietet (auf der Beta nie – dort gibt es keine
  // Zusammenfassung, außer per Skript in Tests).
  let config: AiConfig | undefined;
  if (AI_OPTION) {
    void Promise.all([import("../chat/aiConfig.js"), import("../brain/mask.js"), import("../brain/client.js")]).then(([{ aiConfig }, { maskPeople }, { BrainClient }]) => {
      config = aiConfig();
      maskPeople(() => new BrainClient(client).personNames());
      if (!config.getState().loaded) void config.load();
      config.subscribe(notify);
      notify();
    });
  }

  // Der Ton geht schon während der Aufnahme auf das Gerät (interrupted.ts), nicht erst nach dem Stop. Beim Gast nicht.
  const device = () => (isGuest() ? undefined : deviceNode.get());
  let tapes: Tapes | undefined;
  /** Mitschnitt der Aufnahme, die gerade gespeichert wird (daneben kann schon die nächste laufen). */
  let saving: Tapes | undefined;
  /** Ein Mitschnitt liegt noch hier, weil er sich nicht speichern ließ. */
  let left = false;
  /** Spuren je Meeting, die weder der Workspace noch der Mitschnitt hat (Platte voll): nur dieses Fenster hält sie noch. */
  const unsaved = new Map<string, RecoveredTrack[]>();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const tryLater = () => { clearTimeout(retryTimer); retryTimer = setTimeout(retry, 15_000); };
  const putAudio = async (name: string, blob: Blob, mime: string) => {
    const bytes = await blob.arrayBuffer();
    const size = bytes.byteLength;
    const info = await client.assetPut(name, bytes, mime);
    if (!urls.has(info.id)) urls.set(info.id, URL.createObjectURL(blob));
    return { id: info.id, name, size, mime };
  };

  const recorder = new MeetingRecorder({
    capture: tapeCapture(startBrowserCapture, () => ({ device: device(), page: heldPage }), (t) => { tapes = t; }),
    end: () => host.stop(),
    // BSD-453: in der Mac-App gibt es keine „browser settings“.
    ...(isTauri() ? { micBlockedHint: MIC_HINT_MAC } : {}),
    async saveAudio(t: CapturedTrack) {
      const tape = t.role === "upload" ? undefined : saving;
      try {
        const asset = await putAudio(t.name, t.data as Blob, t.mime);
        tape?.stored(t.role, asset.id);
        return asset;
      } catch (e) {
        if (!tape) throw e;
        tape.stored(t.role, undefined);
        const only = await tape.unkept({ ...t, data: t.data as Blob });
        if (only) {
          unsaved.set(only.meeting, [...(unsaved.get(only.meeting) ?? []), only]);
          tryLater();
          throw new Error("this device can't store it right now. It is only in this window. Make room and try again.");
        }
        throw new Error((e instanceof Error ? e.message : String(e)).replace(/\.?$/, ".") + " Based keeps it on this device and tries again.");
      }
    },
    async loadAudio(asset) {
      const r = await client.assetGet(asset.id);
      if (!r.ok) throw new Error(r.message);
      return new Blob([r.bytes], { type: asset.mime ?? "audio/webm" });
    },
    transcriber: () => { void probeServer(); return activeTranscriber(); },
    // Feedback 14. 11.: auf Akku nur aufnehmen, am Strom transkribieren (Einstellung „When plugged in“).
    deferTranscription: async () => meetingTranscribePref.get() === "plugged-in" && (await battery()) === true,
    async engine(): Promise<ChatEngine | undefined> {
      if (script) return new ScriptedEngine({ script, label: "Scripted" });
      const choice = config?.activeModel();
      if (!config || !choice) return undefined;
      return config.engine(choice, { system: MEETING_SUMMARY_SYSTEM, maxSteps: 2, policy: { mode: "plan" } });
    },
  });
  recorder.subscribe(notify);
  // Mac-App: kann die Hülle Systemton aufnehmen? Danach zeigt der Meeting-Block den Schalter (vorgewählt).
  if (isTauri()) void probeNativeSystemAudio().then(notify);

  // Warteschlange der Transkripte für später: nach dem Stop eintragen, am Strom (oder beim nächsten Start) nachholen.
  let fakeBattery: boolean | undefined;
  const battery = async () => (fakeBattery !== undefined ? fakeBattery : onBattery());
  const queue = (page: string | undefined, meeting: string, on: boolean) => {
    const rest = pendingTranscripts.get().filter((p) => p.meeting !== meeting);
    pendingTranscripts.set(on && page ? [...rest, { page, meeting }] : rest);
    syncWatch();
  };
  let lastStore: WorkspaceStore | undefined;
  let draining = false;
  const completed = (store: WorkspaceStore, id: string) => {
    const info = meetingInfo(store, id);
    if (info?.status === "done" && !info.transcribePending && !recorder.errorFor(id)) {
      void client.agents({ op: "callTranscribed", id }).catch(() => undefined);
    }
  };
  /** Wartezeit bis zum nächsten Versuch, wenn eine Seite sich nicht öffnen ließ (verdoppelt sich, höchstens 15 min). */
  let again = 30_000;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    if (waiting !== undefined) return;
    waiting = setTimeout(() => { waiting = undefined; void drain(); }, again);
    again = Math.min(again * 2, 15 * 60_000);
  };
  const drain = async (force = false) => {
    if (draining || recorder.getState().recording) return;
    const list = pendingTranscripts.get();
    if (!list.length || !activeTranscriber()) return;
    if (!force && meetingTranscribePref.get() === "plugged-in" && (await battery()) !== false) return;
    draining = true;
    let kept = false;
    try {
      for (const p of list) {
        let r: PageReplica | undefined;
        try {
          r = await client.openPage(p.page);
          const info = meetingInfo(r.store, p.meeting);
          if (info?.transcribePending) { await recorder.finalize(r.store, p.meeting, { force: true }); completed(r.store, p.meeting); }
          if (!meetingInfo(r.store, p.meeting)?.transcribePending) queue(undefined, p.meeting, false);
        } catch {
          // Ausgetragen wird nur, was es sicher nicht mehr gibt; sonst käme das Transkript nie.
          const gone = await client.calls({ op: "get", id: p.meeting }).then((found) => found === undefined, () => false);
          if (gone) queue(undefined, p.meeting, false); else kept = true;
        } finally {
          r?.close();
        }
      }
    } finally {
      draining = false;
      if (kept) later(); else again = 30_000;
    }
  };
  let unwatch: (() => void) | undefined;
  function syncWatch() {
    const want = pendingTranscripts.get().length > 0;
    if (want && !unwatch) unwatch = watchPower(() => void drain());
    if (!want && unwatch) { unwatch(); unwatch = undefined; }
  }
  syncWatch();
  // Abnahme 22.12.: Aufnahmen, die ohne erreichbaren Server gemacht wurden (unterwegs, Server aus, Modell fehlt),
  // warten hier. Nachgeholt wird, sobald ein Server transkribieren kann: nach dem Start, wenn die App wieder nach
  // vorn kommt, wenn das Netz zurück ist und wenn ein Server verbunden wird. Ohne Wartende wird nicht gefragt.
  const retry = () => {
    if (left || unsaved.size) { left = false; void recover(); }
    if (pendingTranscripts.get().length) void probeServer(true);
  };
  setTimeout(() => { if (activeTranscriber()) void drain(); else retry(); }, 10_000);
  if (typeof window !== "undefined") {
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") retry(); });
  }
  syncConfig.subscribe(retry);
  let letGo: (() => void) | undefined;
  const heal = async ({ page, meeting }: { page: string; meeting: string }) => {
    const r = await client.openPage(page);
    try {
      if (r.store.isReadOnly) return;
      const held = unsaved.get(meeting) ?? [];
      const tracks = [...(await recoverMeetingTracks(device(), meeting)).filter((t) => !held.some((h) => h.id === t.id)), ...held];
      // Nur ein Mitschnitt, und der gehört noch einem anderen Fenster: nichts anfassen.
      if (!tracks.length && !activeMeetings.get().some((m) => m.meeting === meeting)) return;
      if (tracks.length && !meetingInfo(r.store, meeting)) {
        for (const t of tracks) await offerAsVoiceNote(t.id);
        return;
      }
      const restored = await restoreTracks(r.store, meeting, tracks, (t) => putAudio(t.name, t.data, t.mime));
      const rest = held.filter((t) => !restored.saved.includes(t.id));
      if (rest.length) { unsaved.set(meeting, rest); tryLater(); } else unsaved.delete(meeting);
      if (restored.failed) left = true; else recorder.clearError(meeting);
      if (held.length) notify();
      // Was nur dieses Fenster hat, steht schon als Meldung am Block; „Based keeps it on this device“ wäre falsch.
      if (rest.length && !restored.added) return;
      if (settleInterrupted(r.store, meeting, restored)) queue(page, meeting, true);
      // Erst löschen, wenn der Block mit der Spur wirklich auf der Platte steht.
      await client.settled();
      if (!r.lastError) for (const id of restored.saved) await discardRecording(id);
    } finally { r.close(); }
  };
  const recover = () => journaledMeetings(device())
    .then((journaled) => recoverMeetings(heal, undefined, [...journaled, ...[...unsaved.values()].map(([t]) => t!).filter((t) => !journaled.some((j) => j.meeting === t.meeting))]))
    .then(() => drain());
  // Der Host kommt oft erst nach dem Start dazu (lazyHost.ts); dann ist der Workspace schon offen.
  if (client.getState().ready) void recover();
  else {
    const whenReady = client.subscribe(() => {
      if (!client.getState().ready) return;
      whenReady();
      void recover();
    });
  }
  const remember = (store: WorkspaceStore, meetingID: string) => {
    if (meetingInfo(store, meetingID)?.transcribePending) queue(store.containingPage(meetingID), meetingID, true);
    else completed(store, meetingID);
  };

  const player = new MeetingPlayer({
    async url(id) {
      const known = urls.get(id);
      if (known) return known;
      const r = await client.assetGet(id);
      if (!r.ok) throw new Error(r.message);
      const u = URL.createObjectURL(soundBlob(r.bytes));
      urls.set(id, u);
      return u;
    },
  }, notify);

  // Die Aufnahme läuft weiter, wenn die Seite geschlossen wird: solange hält der Dienst die Seiten-Replik offen.
  let held: PageReplica | undefined;
  let heldPage: string | undefined;
  let unwatchPage: (() => void) | undefined;
  const hold = async (store: WorkspaceStore, meetingID: string): Promise<WorkspaceStore> => {
    const page = store.containingPage(meetingID);
    heldPage = page;
    if (!page) return store;
    try {
      const r = await client.openPage(page);
      held = r;
      // Seite der laufenden Aufnahme im Papierkorb: Mikrofon aus. Das bis dahin Gesagte liegt mit auf der Seite.
      unwatchPage = r.store.observe(() => {
        if (r.store.blocks.get(page)?.trashedAt === undefined) return;
        unwatchPage?.();
        setTimeout(() => void host.stop().catch(() => undefined));
      });
      return r.store === store ? store : r.store;
    } catch {
      return store;
    }
  };
  const release = () => {
    unwatchPage?.();
    unwatchPage = undefined;
    held?.close();
    held = undefined;
    heldPage = undefined;
  };

  const hooks: MeetingTestHooks = {
    useTranscriber(lines) {
      transcriber = lines ? new FixedTranscriber(lines) : undefined;
      notify();
    },
    useSummaryScript(steps) {
      script = steps;
      notify();
    },
    async usePower(b) {
      fakeBattery = b;
      await drain();
    },
  };
  (globalThis as { __basedMeeting?: MeetingTestHooks }).__basedMeeting = hooks;

  let starting = false;
  const host: WebMeetingHost = {
    getState() {
      if (!cached) {
        const r = recorder.getState();
        cached = { ...r, playback: player.playback, unsaved: [...unsaved.keys()] };
      }
      return cached;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    recordingPage: () => (recorder.getState().recording ? heldPage : undefined),
    canRecord: canRecordAudio,
    canCaptureSystemAudio,
    systemAudioByDefault: () => isTauri() && nativeSystemAudioReady() && canRecordAudio(),
    hasTranscriber: () => { void probeServer(); return activeTranscriber() !== undefined; },
    hasSummaryEngine: () => script !== undefined || config?.activeModel() !== undefined,
    summaryAvailable: () => AI_OPTION || script !== undefined,
    errorFor: (id) => recorder.errorFor(id),
    async start(store, meetingID, opts) {
      // Doppelt gedrückt, während noch nach dem Mikrofon gefragt wird: der erste Start zählt.
      if (starting || recorder.getState().recording) return;
      starting = true;
      try {
        player.stop();
        const target = await hold(store, meetingID);
        lastStore = target;
        await recorder.start(target, meetingID, opts);
        if (!recorder.getState().recording) release();
        else {
          const page = target.containingPage(meetingID);
          letGo?.();
          letGo = page ? holdMeeting({ page, meeting: meetingID }) : undefined;
        }
      } finally { starting = false; }
    },
    async startOnPage(pageID) {
      if (recorder.getState().recording) return false;
      let r: PageReplica | undefined;
      try {
        r = await client.openPage(pageID);
        const store = r.store;
        const meetingID = store.descendants(pageID).find((id) => store.blocks.get(id)?.type === "meeting");
        if (!meetingID) return false;
        await this.start(store, meetingID, { systemAudio: this.systemAudioByDefault?.() ?? false });
        return recorder.getState().recording;
      } finally {
        r?.close();
      }
    },
    async finishVoiceNote(pageID, assetID) {
      await probeServer();
      const page = await client.openPage(pageID);
      try {
        const id = page.store.children("b:" + pageID).find(blockID => {
          const info = meetingInfo(page.store, blockID);
          return info?.tracks?.length === 1 && info.tracks[0]?.asset.id === assetID && info.tracks[0].role === "upload";
        });
        // Eine wiederholte Zustellung (verlorene Quittung, Watch-Übertragung) transkribiert nicht noch einmal.
        if (!id || page.store.isReadOnly || meetingTranscript(page.store, id).length) return;
        if (!activeTranscriber()) {
          // Kein Server, der gerade transkribieren kann: vormerken statt vergessen. Die Aufnahme bleibt abspielbar,
          // der Block sagt „transcript comes later“, und `retry` holt den Text nach.
          updateMeeting(page.store, id, (m) => { m.transcribePending = true; }, { name: "Transcribe later", undoable: false });
          queue(pageID, id, true);
          return;
        }
        await recorder.finalize(page.store, id, { first: true });
        remember(page.store, id);
      } finally { page.close(); }
    },
    async importOnPage(pageID, file) {
      let r: PageReplica | undefined;
      try {
        r = await client.openPage(pageID);
        const store = r.store;
        const meetingID = store.descendants(pageID).find((id) => store.blocks.get(id)?.type === "meeting");
        if (!meetingID) return false;
        // Der Ton geht vor: antwortet der Server nicht gleich, wird erst gespeichert und das Transkript nachgeholt.
        await Promise.race([probeServer().catch(() => undefined), new Promise((done) => setTimeout(done, 3000))]);
        const waits = !activeTranscriber() && (await transcriptionServers()).length > 0;
        if (!meetingInfo(store, meetingID)?.tracks?.length) nameImportedMeeting(store, meetingID, file.name);
        const done = holdMeeting({ page: pageID, meeting: meetingID });
        try {
          const ok = await recorder.importRecording(store, meetingID, file);
          if (ok && waits && !meetingTranscript(store, meetingID).length) updateMeeting(store, meetingID, (m) => { m.transcribePending = true; }, { name: "Transcribe later", undoable: false });
          if (ok) remember(store, meetingID);
          if (waits && activeTranscriber()) void drain();
          return ok;
        } finally { done(); }
      } finally {
        r?.close();
      }
    },
    pause: () => recorder.pause(),
    resume: () => recorder.resume(),
    async stop() {
      const id = recorder.getState().meetingID;
      const store = held?.store ?? lastStore;
      const mine = saving = tapes;
      tapes = undefined;
      try {
        await recorder.stop();
      } finally {
        letGo?.();
        letGo = undefined;
        if (id && store) remember(store, id);
        release();
        // Den Mitschnitt erst löschen, wenn der Block mit der Spur auf der Platte steht. Was dort nicht ankam, bleibt auf
        // dem Gerät und wird nachgeholt (`retry` und der nächste Start).
        if (mine && store) void client.settled().then(() => mine.finish(store)).then((rest) => { left ||= rest; });
      }
    },
    async transcribeNow(store, meetingID) {
      // „Transcribe now“ bei einer vorgemerkten Aufnahme: erst nachsehen, ob inzwischen ein Server da ist.
      if (!activeTranscriber()) await probeServer(true);
      await recorder.finalize(store, meetingID, { force: true });
      completed(store, meetingID);
      if (!meetingInfo(store, meetingID)?.transcribePending) queue(undefined, meetingID, false);
    },
    async saveAgain() { await recover(); },
    async downloadUnsaved(id) {
      for (const t of unsaved.get(id) ?? []) download({ name: t.name, mime: t.mime, data: new Uint8Array(await t.data.arrayBuffer()) });
    },
    pendingReason: () => (meetingTranscribePref.get() === "plugged-in" ? "when this device is plugged in" : "comes later"),
    summarize: (store, meetingID) => recorder.summarize(store, meetingID),
    play(store, meetingID, seconds) {
      void player.play(meetingID, meetingInfo(store, meetingID)?.tracks ?? [], seconds);
    },
    stopPlayback: () => player.stop(),
  };
  return host;
}
