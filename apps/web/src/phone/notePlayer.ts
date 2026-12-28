// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Spielt eine Aufnahme, deren Knopf iOS zeichnet. Der Ton bleibt im Web: Durch die Brücke geht nur, ob er läuft.
import { useEffect, useRef, useState } from "react";
import type { NotificationData } from "@based/brain/inbox";
import type { StoreClient } from "../worker/client.js";

type Sound = File | NonNullable<NotificationData["captureFile"]>;

/** Angehalten, bevor der erste Ton kam: kein Fehler, ein zweiter Tipp spielt weiter. */
const halted = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

export function useNotePlayer(client: StoreClient | undefined) {
  const held = useRef<{ id: string; audio: HTMLAudioElement } | undefined>(undefined);
  /** Lässt den Ton los, auch einen, der nie anlief. */
  const release = (audio: HTMLAudioElement) => { audio.pause(); if (audio.src) URL.revokeObjectURL(audio.src); };
  const [now, setNow] = useState<{ id: string; playing: boolean; failed?: true }>();
  const stop = () => {
    const old = held.current;
    held.current = undefined;
    if (old) release(old.audio);
    setNow(undefined);
  };
  useEffect(() => () => { const old = held.current; held.current = undefined; if (old) release(old.audio); }, []);
  const toggle = async (id: string, sound: Sound) => {
    const old = held.current;
    if (old?.id === id) {
      // Sie wird noch geholt und spielt dann von selbst.
      if (!old.audio.src) return;
      if (old.audio.paused) await old.audio.play().catch((e: unknown) => { if (held.current === old && !halted(e)) setNow({ id, playing: false, failed: true }); }); else old.audio.pause();
      return;
    }
    stop();
    const audio = new Audio(), mine = { id, audio };
    held.current = mine;
    const say = (playing: boolean) => { if (held.current === mine) setNow({ id, playing }); };
    audio.onplaying = () => say(true);
    audio.onpause = audio.onended = () => say(false);
    try {
      let blob: Blob;
      if (sound instanceof File) blob = sound;
      else {
        const got = await client?.assetGet(sound.id);
        if (!got?.ok) throw new Error("Not on this device");
        blob = new Blob([got.bytes], { type: sound.mime ?? "" });
      }
      if (held.current !== mine) return;
      audio.src = URL.createObjectURL(blob);
      await audio.play();
    } catch (e) { if (held.current === mine && !halted(e)) { release(audio); held.current = undefined; setNow({ id, playing: false, failed: true }); } }
  };
  return { now, toggle, stop };
}
