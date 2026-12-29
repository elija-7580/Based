// BSD-226: Was der Meeting-Block von der App braucht – Aufnahme, Wiedergabe, Zusammenfassung. Der Editor kennt nur
// diese Schnittstelle; die Web-App setzt sie aus dem MeetingRecorder (@based/brain) und einem Audio-Player zusammen.
import type { AudioTrackRole, WorkspaceStore } from "@based/core";

export interface MeetingPlayback {
  meetingID: string;
  /** Wo die Wiedergabe begonnen hat (Sekunden im Meeting). */
  from: number;
  /** Aktuelle Position (Sekunden im Meeting). */
  position: number;
  playing: boolean;
  error?: string | undefined;
}

export interface MeetingHostState {
  /** Das Meeting, das gerade aufnimmt. */
  meetingID: string | undefined;
  recording: boolean;
  paused: boolean;
  elapsed: number;
  roles: readonly AudioTrackRole[];
  processing: readonly string[];
  summarizing: readonly string[];
  error: string | undefined;
  warning: string | undefined;
  playback: MeetingPlayback | undefined;
  /** Meetings, deren Aufnahme sich nirgends ablegen ließ: sie liegt nur noch in diesem Fenster. */
  unsaved?: readonly string[];
  /**
   * Feedback 18. 11.: wie die laufende Aufnahme zum Transkript kommt – `live` (Text erscheint schon jetzt), `after`
   * (nach dem Stop), `deferred` (später, z. B. am Strom), `off` (keine Transkription eingerichtet). Fehlt es, zeigt
   * der Block nur „Recording“.
   */
  transcription?: "live" | "after" | "deferred" | "off";
}

export interface MeetingHost {
  /** Gleiches Objekt, solange sich nichts geändert hat (useSyncExternalStore). */
  getState(): MeetingHostState;
  subscribe(onChange: () => void): () => void;
  /** Mikrofon-Aufnahme ist hier möglich. */
  canRecord(): boolean;
  /** Tab-/Systemton lässt sich hier zusätzlich aufnehmen. */
  canCaptureSystemAudio(): boolean;
  /**
   * Systemton ist hier ohne Rückfrage zu haben (Mac-App: Core-Audio-Tap statt Tab-Freigabe) und deshalb vorgewählt –
   * ein Meeting ohne die anderen Stimmen ist selten gewollt.
   */
  systemAudioByDefault?(): boolean;
  /** Es gibt eine Transkription (sonst: Aufnahme + Notizen, Hinweis im Transkript-Tab). */
  hasTranscriber(): boolean;
  /** Eine KI für die Zusammenfassung ist eingerichtet. */
  hasSummaryEngine(): boolean;
  /**
   * Elija 17.11. (Meeting-Notizen in der Beta): `false`, wenn es in diesem Build gar keine KI gibt – dann fehlt der
   * Reiter „Summary“ (kein Hinweis auf Einstellungen, die es nicht gibt). Eine vorhandene Zusammenfassung bleibt sichtbar.
   */
  summaryAvailable?(): boolean;
  /** Letzter Fehler dieses Meetings (Aufnahme, Transkription). */
  errorFor(meetingID: string): string | undefined;
  start(store: WorkspaceStore, meetingID: string, opts: { systemAudio: boolean }): Promise<void>;
  pause(): void;
  resume(): void;
  stop(): Promise<void>;
  summarize(store: WorkspaceStore, meetingID: string): Promise<void>;
  /** Feedback 14. 11.: Transkript, das auf später wartet (`transcribePending`, z. B. bis zum Laden), jetzt erstellen. */
  transcribeNow?(store: WorkspaceStore, meetingID: string): Promise<void>;
  /** Eine Aufnahme aus `unsaved` noch einmal speichern bzw. als Datei herunterladen. */
  saveAgain?(meetingID: string): Promise<void>;
  downloadUnsaved?(meetingID: string): Promise<void>;
  /** Warum das Transkript wartet (für den Hinweis im Block), z. B. „when your Mac is plugged in“. */
  pendingReason?(): string;
  /** Ab `seconds` (im Meeting) abspielen. */
  play(store: WorkspaceStore, meetingID: string, seconds: number): void;
  stopPlayback(): void;
}
