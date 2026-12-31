// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState } from "react";
import { maxDictationSeconds } from "./serverDictation.js";

const clock = (seconds: number) => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

/** The meter observes the existing stream. It never requests another microphone
 * or connects the input to speakers. SpeechRecognition only exposes text. */
export function DictationMeter({ since, stream }: { since: number; stream: MediaStream | undefined }) {
  const meter = useRef<HTMLSpanElement>(null);
  const elapsed = () => Math.max(0, Math.floor((Date.now() - since) / 1000));
  const [seconds, setSeconds] = useState(elapsed);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(elapsed()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  useEffect(() => {
    const host = meter.current;
    if (!host || !stream || typeof AudioContext === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let context: AudioContext | undefined, frame = 0;
    const close = () => {
      cancelAnimationFrame(frame);
      host.removeAttribute("data-live");
      void context?.close().catch(() => undefined);
      context = undefined;
    };
    try {
      context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      const bars = Array.from(host.querySelectorAll("i"));
      const history = bars.map(() => 0);
      let last = 0;
      const draw = (time: number) => {
        if (!context) return;
        frame = requestAnimationFrame(draw);
        if (time - last < 65 || context.state !== "running") return;
        last = time;
        analyser.getFloatTimeDomainData(data);
        let power = 0;
        for (const sample of data) power += sample * sample;
        const level = Math.min(1, Math.sqrt(8 * Math.sqrt(power / data.length)));
        history.shift();
        history.push(level);
        host.dataset.live = "true";
        bars.forEach((bar, i) => { bar.style.transform = "scaleY(" + (0.14 + 0.86 * history[i]!) + ")"; });
      };
      frame = requestAnimationFrame(draw);
      if (context.state === "suspended") void context.resume().catch(close);
    } catch { close(); }
    return close;
  }, [stream]);
  return <span className="dictation-meter" data-testid="dictation-meter">
    <span ref={meter} className="dictation-wave" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} />)}</span>
    <time dateTime={"PT" + seconds + "S"}>{clock(seconds)}{stream && " / " + clock(maxDictationSeconds)}</time>
  </span>;
}
