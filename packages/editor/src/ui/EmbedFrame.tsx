// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Einbettung bekannter Anbieter. Kann ein YouTube-Video hier nicht spielen (gelöscht, Einbetten verboten, Hülle ohne
// Rahmen), steht statt der Fehlertafel von YouTube das Vorschaubild mit Link zum Video da.
import type { EmbedTarget } from "@based/core";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Fehlernummer aus einer Nachricht des YouTube-Players (`{"event":"onError","info":153}`), sonst `undefined`. */
export function playerError(data: unknown): number | undefined {
  if (typeof data !== "string" || !data.includes("onError")) return undefined;
  try {
    const m = JSON.parse(data) as { event?: unknown; info?: unknown } | null;
    return m?.event === "onError" && typeof m.info === "number" ? m.info : undefined;
  } catch {
    return undefined;
  }
}

/** Adresse des Players mit eingeschalteten Meldungen; ohne sie bliebe ein Fehler unbemerkt. */
export const playerSource = (t: EmbedTarget): string => (t.video ? t.src + (t.src.includes("?") ? "&" : "?") + "enablejsapi=1" : t.src);

const LISTEN = JSON.stringify({ event: "listening", id: 1, channel: "widget" });

export function EmbedFrame({ target, url, source, fallback }: {
  target: EmbedTarget;
  url: string;
  /** Adresse für den Rahmen in dieser Hülle; `undefined` als Ergebnis: hier geht kein Rahmen. Ohne: die des Anbieters. */
  source?: ((target: EmbedTarget) => Promise<string | undefined>) | undefined;
  /** Ersatz für Anbieter ohne Vorschaubild. */
  fallback: ReactNode;
}) {
  const own = playerSource(target);
  // null: noch offen, "": hier geht kein Rahmen
  const [asked, setAsked] = useState<{ for: string; src: string } | null>(null);
  const [failed, setFailed] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef(target);
  latest.current = target;
  useEffect(() => {
    if (!source) return;
    let live = true;
    source(latest.current).catch(() => undefined).then((s) => { if (live) setAsked({ for: own, src: s ?? "" }); });
    return () => { live = false; };
  }, [own, source]);
  const src = source ? (asked?.for === own ? asked.src : null) : own;

  useEffect(() => {
    if (!target.video || !src) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && playerError(e.data) !== undefined) setFailed(own);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [own, src, target.video]);

  const page = target.page ?? url;
  const shape = { aspectRatio: String(target.aspect) };
  if (src === "" && !target.video) return fallback;
  return (
    <figure className="bx2-embed bx2-embed-frame-wrap" data-embed="" data-provider={target.provider} contentEditable={false}>
      {src === null ? <div className="bx2-embed-frame" style={shape} />
        : target.video && (src === "" || failed === own) ? <VideoPreview video={target.video} href={page} shape={shape} />
        : <iframe key={src} ref={frame} className="bx2-embed-frame" src={src} title={`${target.provider} embed`} style={shape}
            sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms" allow="fullscreen; picture-in-picture; encrypted-media"
            referrerPolicy="strict-origin-when-cross-origin" loading="lazy"
            {...(target.video ? { onLoad: () => frame.current?.contentWindow?.postMessage(LISTEN, "*") } : {})} />}
      <figcaption className="bx2-muted"><a href={page} target="_blank" rel="noopener noreferrer">{target.provider} · {page}</a></figcaption>
    </figure>
  );
}

function VideoPreview({ video, href, shape }: { video: string; href: string; shape: { aspectRatio: string } }) {
  const [image, setImage] = useState(true);
  return (
    <a className="bx2-embed-frame bx2-video-preview" style={shape} href={href} target="_blank" rel="noopener noreferrer" data-testid="video-preview">
      {image ? <img src={`https://i.ytimg.com/vi/${video}/hqdefault.jpg`} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" onError={() => setImage(false)} /> : null}
      <span className="bx2-video-preview-label">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M7 4.5v15l12-7.5z" /></svg>
        Watch on YouTube
      </span>
    </a>
  );
}
