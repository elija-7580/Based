// Logo-Intro: das B kommt einmal herein und bleibt als Zeichen stehen (Ablauf in logoTimeline.ts). Läuft genau einmal;
// mit „Bewegung reduzieren“ steht sofort das fertige Zeichen. Farbe nur über die Klasse aus Tokens (logoIntro.css).
// Das Zeichen ist eine Grafik, kein Icon – deshalb eigenes SVG (Ausnahme in tokens-only.test.ts).
import { useLayoutEffect, useRef } from "react";
import { reducedMotion } from "../shell/motion.js";
import { LOGO_INTRO_DONE, MARK, logoIntroFrame, type LogoIntroFrame } from "./logoTimeline.js";
import "./logoIntro.css";

export function LogoIntro({ label = "Based" }: { label?: string }) {
  const root = useRef<SVGSVGElement>(null);
  const walker = useRef<SVGGElement>(null);
  const back = useRef<SVGGElement>(null);
  const front = useRef<SVGGElement>(null);

  useLayoutEffect(() => {
    const draw = (f: LogoIntroFrame) => {
      if (f.done) {
        for (const el of [walker.current, back.current, front.current]) el?.removeAttribute("transform");
        walker.current?.removeAttribute("opacity");
        root.current?.setAttribute("data-state", "done");
        return;
      }
      const n = (v: number) => v.toFixed(2);
      walker.current?.setAttribute("transform", `translate(${n(f.x)} ${n(f.y)})`);
      walker.current?.setAttribute("opacity", n(f.opacity));
      back.current?.setAttribute("transform", `rotate(${n(f.back)} ${MARK.back.hip.join(" ")})`);
      front.current?.setAttribute("transform", `rotate(${n(f.front)} ${MARK.front.hip.join(" ")})`);
    };
    if (reducedMotion() || typeof requestAnimationFrame !== "function") return draw(logoIntroFrame(LOGO_INTRO_DONE));
    root.current?.setAttribute("data-state", "playing");
    const start = performance.now();
    let id = 0;
    const tick = (now: number) => {
      const f = logoIntroFrame(now - start);
      draw(f);
      if (!f.done) id = requestAnimationFrame(tick);
    };
    draw(logoIntroFrame(0));
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  const leg = (l: typeof MARK.back) => <>
    <path className="leg" d={l.d} strokeWidth={MARK.legWidth} />
    <path className="shoe" transform={l.shoe} d={MARK.shoe} strokeWidth={MARK.shoeEdge} />
  </>;
  return (
    <svg ref={root} className="logo-intro" viewBox="0 0 100 100" role="img" aria-label={label} data-testid="logo-intro" data-state="done">
      <g ref={walker} className="walker">
        <g ref={back}>{leg(MARK.back)}</g>
        <g ref={front}>{leg(MARK.front)}</g>
        <path className="body" d={MARK.body} />
      </g>
    </svg>
  );
}
