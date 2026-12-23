// Logo-Intro: das Based-Zeichen, das sich einmal in einem Strich zeichnet (Ablauf in logoTimeline.ts). Läuft genau einmal;
// mit „Bewegung reduzieren“ steht sofort das fertige Zeichen. Farben nur über Klassen aus Tokens (logoIntro.css).
// Das Zeichen ist eine Grafik, kein Icon – deshalb eigenes SVG (Ausnahme in tokens-only.test.ts).
import { useLayoutEffect, useRef } from "react";
import { reducedMotion } from "../shell/motion.js";
import { LOGO_INTRO_DONE, MARK, logoIntroFrame, type LogoIntroFrame } from "./logoTimeline.js";
import "./logoIntro.css";

export function LogoIntro({ label = "Based" }: { label?: string }) {
  const root = useRef<SVGSVGElement>(null);
  const stroke = useRef<SVGPathElement>(null);
  const dot = useRef<SVGCircleElement>(null);

  useLayoutEffect(() => {
    const draw = (f: LogoIntroFrame) => {
      const line = stroke.current;
      if (f.draw < 1) {
        // Länge des Pfads ist auf 1 gesetzt (pathLength): ein Strich von 0 bis `draw`, der Rest bleibt leer
        line?.setAttribute("stroke-dasharray", `${f.draw.toFixed(4)} 2`);
        line?.setAttribute("opacity", f.draw > 0 ? "1" : "0");
      } else {
        line?.removeAttribute("stroke-dasharray");
        line?.setAttribute("opacity", "1");
      }
      dot.current?.setAttribute("r", (MARK.dot.radius * f.dot).toFixed(3));
      if (f.done) root.current?.setAttribute("data-state", "done");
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

  return (
    <svg ref={root} className="logo-intro" viewBox="0 0 100 100" role="img" aria-label={label} data-testid="logo-intro" data-state="done">
      <path ref={stroke} className="stroke" d={MARK.path} pathLength={1} strokeWidth={MARK.stroke} />
      <circle ref={dot} className="dot" cx={MARK.dot.x} cy={MARK.dot.y} r={MARK.dot.radius} />
    </svg>
  );
}
