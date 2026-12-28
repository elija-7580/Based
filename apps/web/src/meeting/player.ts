// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-226: Wiedergabe einer Meeting-Aufnahme ab einer Stelle. Spielt alle Spuren der Aufnahme, in die die Stelle
// fällt, gleichzeitig (Mikrofon + geteilter Ton); die Bytes kommen aus dem Asset-Speicher (lokal oder Sync-Server).
import type { MeetingTrack } from "@based/core";
import type { MeetingPlayback } from "@based/editor";
import { safeBlobType } from "@based/sync";

export interface AudioSource {
  /** Blob-URL einer Spur (wirft, wenn die Datei nicht geladen werden kann). */
  url(assetID: string): Promise<string>;
}

/**
 * Der Ton als Blob mit seinem Typ aus den ersten Bytes. Ohne Typ spielt WebKit nur WAV: Eine Aufnahme vom iPhone (mp4)
 * endete mit „The operation is not supported.“ (Astra F114).
 */
export function soundBlob(bytes: ArrayBuffer): Blob {
  const type = safeBlobType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 16)));
  return new Blob([bytes], type === "application/octet-stream" ? {} : { type: type.replace(/^video\//, "audio/") });
}

const endOf = (t: MeetingTrack) => t.offset + (t.duration ?? Infinity);

/** Die Spuren, die zur Stelle `seconds` gehören: die Aufnahme, in die sie fällt, sonst die nächste davor. Die am längsten läuft, führt (zuerst). */
export function tracksAt(tracks: readonly MeetingTrack[], seconds: number): MeetingTrack[] {
  if (tracks.length === 0) return [];
  const longestFirst = (list: MeetingTrack[]) => list.sort((a, b) => (endOf(a) === endOf(b) ? 0 : endOf(b) - endOf(a)));
  const started = tracks.filter((t) => t.offset <= seconds);
  // An der Naht zweier Dateien nur die, die gerade läuft; eine, die eben zu Ende ging, finge sonst von vorn an.
  const running = started.filter((t) => seconds < endOf(t));
  if (running.length) return longestFirst(running);
  const inside = started.filter((t) => seconds < endOf(t) + 0.5);
  if (inside.length) return longestFirst(inside);
  if (!started.length) {
    const first = Math.min(...tracks.map((t) => t.offset));
    return longestFirst(tracks.filter((t) => t.offset === first));
  }
  const last = Math.max(...started.map(endOf));
  return longestFirst(started.filter((t) => endOf(t) > last - 1));
}

/** Eine laufende Spur. */
export interface Voice { el: HTMLAudioElement; track: MeetingTrack }

/** Die nächste Datei derselben Spur, solange die führende Spur noch läuft (langer Systemton besteht aus mehreren Dateien). */
export function pieceAfter(tracks: readonly MeetingTrack[], track: MeetingTrack, lead: MeetingTrack): MeetingTrack | undefined {
  return tracks.filter((t) => t.role === track.role && t.offset > track.offset && t.offset < endOf(lead) - 0.5).sort((a, b) => a.offset - b.offset)[0];
}

/**
 * Endet `voice` vor der führenden Spur, geht es mit ihrer nächsten Datei an der Stelle weiter, an der die führende ist.
 * `swap` trägt sie statt der alten ein und antwortet `false`, wenn inzwischen etwas anderes läuft.
 */
export function followPieces(voice: Voice, lead: Voice, tracks: readonly MeetingTrack[], url: (assetID: string) => Promise<string>, swap: (from: Voice, to: Voice) => boolean): void {
  const next = voice === lead ? undefined : pieceAfter(tracks, voice.track, lead.track);
  if (!next) return;
  void url(next.asset.id).catch(() => undefined); // früh holen, damit an der Naht keine Lücke entsteht
  voice.el.addEventListener("ended", () => void (async () => {
    const to: Voice = { el: new Audio(await url(next.asset.id)), track: next };
    if (!swap(voice, to)) return;
    to.el.playbackRate = lead.el.playbackRate;
    to.el.currentTime = Math.max(0, lead.track.offset + lead.el.currentTime - next.offset);
    followPieces(to, lead, tracks, url, swap);
    if (!lead.el.paused) await to.el.play();
  })().catch(() => undefined), { once: true }); // nicht ladbar: die führende Spur läuft weiter
}

/**
 * Rollen, die erst nach dem Start der Wiedergabe beginnen (der Systemton oft eine Sekunde nach dem Mikrofon), setzen an
 * ihrer Stelle ein. `add` trägt sie ein und antwortet `false`, wenn inzwischen etwas anderes läuft.
 */
export function joinLater(lead: Voice, seconds: number, tracks: readonly MeetingTrack[], url: (assetID: string) => Promise<string>, add: (voice: Voice) => boolean, swap: (from: Voice, to: Voice) => boolean): void {
  const now = new Set(tracksAt(tracks, seconds).map((t) => t.role));
  const next = new Map<string, MeetingTrack>();
  for (const t of tracks) {
    if (now.has(t.role) || t.offset <= seconds || t.offset >= endOf(lead.track) - 0.5) continue;
    if (t.offset < (next.get(t.role)?.offset ?? Infinity)) next.set(t.role, t);
  }
  for (const track of next.values()) {
    void url(track.asset.id).catch(() => undefined);
    const due = () => {
      if (lead.track.offset + lead.el.currentTime < track.offset) return;
      lead.el.removeEventListener("timeupdate", due);
      void (async () => {
        const voice: Voice = { el: new Audio(await url(track.asset.id)), track };
        if (!add(voice)) return;
        voice.el.playbackRate = lead.el.playbackRate;
        voice.el.currentTime = Math.max(0, lead.track.offset + lead.el.currentTime - track.offset);
        followPieces(voice, lead, tracks, url, swap);
        if (!lead.el.paused) await voice.el.play();
      })().catch(() => undefined);
    };
    lead.el.addEventListener("timeupdate", due);
  }
}

/** Wo es weitergeht, wenn die führende Spur endet, eine andere derselben Aufnahme aber noch läuft (Mikrofon abgezogen). */
export function stillRunning(tracks: readonly MeetingTrack[], lead: MeetingTrack): number | undefined {
  if (lead.duration === undefined) return undefined;
  const at = endOf(lead);
  return tracks.some((t) => t.offset < at && endOf(t) > at + 0.5) ? at : undefined;
}

export class MeetingPlayer {
  private audios: Voice[] = [];
  private state: MeetingPlayback | undefined;
  private token = 0;

  constructor(private readonly source: AudioSource, private readonly onChange: () => void) {}

  get playback(): MeetingPlayback | undefined {
    return this.state;
  }

  private set(p: MeetingPlayback | undefined) {
    this.state = p;
    this.onChange();
  }

  async play(meetingID: string, tracks: readonly MeetingTrack[], seconds: number): Promise<void> {
    this.stop(false);
    const token = ++this.token;
    const chosen = tracksAt(tracks, seconds);
    this.set({ meetingID, from: seconds, position: seconds, playing: false });
    if (chosen.length === 0) {
      this.set({ meetingID, from: seconds, position: seconds, playing: false, error: "No recording yet." });
      return;
    }
    try {
      const urls = await Promise.all(chosen.map((t) => this.source.url(t.asset.id)));
      if (token !== this.token) return;
      this.audios = chosen.map((t, i) => {
        const el = new Audio(urls[i]);
        el.preload = "auto";
        return { el, track: t };
      });
      const lead = this.audios[0]!;
      const url = (id: string) => this.source.url(id);
      const swap = (from: Voice, to: Voice) => {
        if (token !== this.token || !this.audios.includes(from)) return false;
        this.audios = this.audios.map((x) => (x === from ? to : x));
        return true;
      };
      for (const a of this.audios) followPieces(a, lead, tracks, url, swap);
      joinLater(lead, seconds, tracks, url, (voice) => {
        if (token !== this.token) return false;
        this.audios = [...this.audios, voice];
        return true;
      }, swap);
      lead.el.addEventListener("timeupdate", () => {
        if (token === this.token && this.state) this.set({ ...this.state, position: lead.track.offset + lead.el.currentTime });
      });
      lead.el.addEventListener("ended", () => {
        // Zu Ende heißt wieder am Anfang: Es bietet sich „Play recording“ an, nichts zum Anhalten.
        if (token !== this.token) return;
        const at = stillRunning(tracks, lead.track);
        if (at === undefined) this.stop();
        else void this.play(meetingID, tracks, at);
      });
      await Promise.all(this.audios.map(async ({ el, track }) => {
        el.currentTime = Math.max(0, seconds - track.offset);
        await el.play();
      }));
      if (token === this.token) this.set({ meetingID, from: seconds, position: seconds, playing: true });
    } catch (e) {
      if (token !== this.token) return;
      this.set({ meetingID, from: seconds, position: seconds, playing: false, error: "Can't play the recording: " + (e instanceof Error ? e.message : String(e)) });
    }
  }

  stop(notify = true) {
    this.token++;
    for (const a of this.audios) {
      a.el.pause();
      a.el.removeAttribute("src");
    }
    this.audios = [];
    if (notify) this.set(undefined);
  }
}
