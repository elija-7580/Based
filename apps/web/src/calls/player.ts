// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wiedergabe einer Aufnahme auf der Call-Seite: Start/Pause, Springen, Tempo, Position. Spielt wie meeting/player.ts
// alle Spuren der Stelle gleichzeitig (Mikrofon + geteilter Ton) und geht am Ende einer Teilaufnahme zur nächsten.
import type { MeetingTrack } from "@based/core";
import { tracksAt } from "../meeting/player.js";

export interface CallPlayerState {
  position: number;
  playing: boolean;
  loading: boolean;
  rate: number;
  error: string | undefined;
}

export const RATES = [1, 1.25, 1.5, 1.75, 2] as const;

/** Gesamtlänge: die gespeicherte Dauer, sonst das Ende der letzten Spur. */
export function totalSeconds(tracks: readonly MeetingTrack[], duration: number | undefined): number {
  const end = Math.max(0, ...tracks.map((t) => t.offset + (t.duration ?? 0)));
  return Math.max(duration ?? 0, end);
}

export class CallPlayer {
  private state: CallPlayerState = { position: 0, playing: false, loading: false, rate: 1, error: undefined };
  private listeners = new Set<() => void>();
  private audios: { el: HTMLAudioElement; offset: number }[] = [];
  private groupOffset: number | undefined;
  private token = 0;

  constructor(private readonly url: (assetID: string) => Promise<string>, private tracks: readonly MeetingTrack[], private total: number) {}

  setTracks(tracks: readonly MeetingTrack[], total: number) {
    this.tracks = tracks;
    this.total = total;
  }

  getState = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => void this.listeners.delete(fn); };

  private set(patch: Partial<CallPlayerState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  toggle() {
    if (this.state.playing) this.pause();
    else void this.play(this.state.position >= this.total - 0.2 ? 0 : this.state.position);
  }

  pause() {
    for (const a of this.audios) a.el.pause();
    this.set({ playing: false });
  }

  skip(delta: number) {
    this.seek(this.state.position + delta);
  }

  /** An eine Stelle springen; läuft die Wiedergabe (oder `play`), dort weiterspielen. */
  seek(seconds: number, play = this.state.playing) {
    const to = Math.max(0, Math.min(seconds, this.total));
    if (play) void this.play(to);
    else {
      this.unload();
      this.set({ position: to, playing: false, loading: false });
    }
  }

  setRate(rate: number) {
    for (const a of this.audios) a.el.playbackRate = rate;
    this.set({ rate });
  }

  async play(seconds: number): Promise<void> {
    const token = ++this.token;
    const chosen = tracksAt(this.tracks, seconds);
    if (chosen.length === 0) {
      this.set({ position: seconds, playing: false, loading: false, error: "This call has no recording." });
      return;
    }
    const offset = chosen[0]!.offset;
    try {
      if (this.groupOffset !== offset || this.audios.length === 0) {
        this.unload(false);
        this.set({ position: seconds, loading: true, playing: false });
        const urls = await Promise.all(chosen.map((t) => this.url(t.asset.id)));
        if (token !== this.token) return;
        this.audios = chosen.map((t, i) => {
          const el = new Audio(urls[i]);
          el.preload = "auto";
          return { el, offset: t.offset };
        });
        this.groupOffset = offset;
        const lead = this.audios[0]!;
        lead.el.addEventListener("timeupdate", () => {
          if (this.audios[0] === lead && this.state.playing) this.set({ position: lead.offset + lead.el.currentTime });
        });
        lead.el.addEventListener("ended", () => { if (this.audios[0] === lead) this.ended(lead.offset); });
      }
      await Promise.all(this.audios.map(async ({ el, offset: o }) => {
        el.playbackRate = this.state.rate;
        el.currentTime = Math.max(0, seconds - o);
        await el.play();
      }));
      if (token === this.token) this.set({ position: seconds, playing: true, loading: false, error: undefined });
    } catch (e) {
      if (token !== this.token) return;
      this.unload(false);
      this.set({ playing: false, loading: false, error: "This recording can't be played: " + (e instanceof Error ? e.message : String(e)) });
    }
  }

  /** Teilaufnahme zu Ende: mit der nächsten weiter, sonst anhalten. */
  private ended(offset: number) {
    const next = Math.min(...this.tracks.map((t) => t.offset).filter((o) => o > offset));
    if (Number.isFinite(next)) void this.play(next);
    else this.set({ playing: false, position: this.total });
  }

  private unload(bump = true) {
    if (bump) this.token++;
    for (const a of this.audios) {
      a.el.pause();
      a.el.removeAttribute("src");
    }
    this.audios = [];
    this.groupOffset = undefined;
  }

  dispose() {
    this.unload();
    this.listeners.clear();
  }
}
