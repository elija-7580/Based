// Logo-Intro: das b zeichnet sich in einem Strich (Stamm hinunter, um den Bauch, zurück zum Stamm), dann setzt sich der
// blaue Punkt hinein. Reine Zeitfunktion (getestet); die Ansicht steht in LogoIntro.tsx.
//
// Bewusste Ausnahme von „120/180 ms, ohne Federn“ (docs/design/README.md, Abschnitt „Logo-Intro“): ein Markenmoment,
// der einmal läuft. Die Zeiten sind deshalb eigene Werte und keine Motion-Tokens. Alle Maße im Raster des Zeichens
// (viewBox 0 0 100 100, docs/design/logo/build.mjs; dass beide gleich sind, prüft logoFiles.test.ts).

/** Das fertige Zeichen: ein Strich und ein Punkt. */
export const MARK = {
  path: "M29.5 14.5V65a20.5 20.5 0 1 0 20.5 -20.5H29.5",
  stroke: 13,
  dot: { x: 50, y: 65, radius: 8 },
} as const;

/** Ablauf in Millisekunden ab Start. */
export const TIMING = { strokeStart: 150, strokeDuration: 1000, dotStart: 1100, dotDuration: 420 } as const;

/** Ab hier steht das Zeichen still. */
export const LOGO_INTRO_DONE = TIMING.dotStart + TIMING.dotDuration;

export interface LogoIntroFrame {
  /** gezeichneter Anteil des Strichs, 0 bis 1 */
  draw: number;
  /** Größe des Punkts, 1 = fertig; geht kurz etwas darüber */
  dot: number;
  done: boolean;
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const easeInOut = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
const easeOutBack = (k: number) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;

/** Das Bild zum Zeitpunkt `t` (ms seit Start). Ab `LOGO_INTRO_DONE` das ruhende Zeichen. */
export function logoIntroFrame(t: number): LogoIntroFrame {
  if (!(t < LOGO_INTRO_DONE)) return { draw: 1, dot: 1, done: true };
  return {
    draw: easeInOut(clamp((t - TIMING.strokeStart) / TIMING.strokeDuration)),
    dot: t <= TIMING.dotStart ? 0 : easeOutBack(clamp((t - TIMING.dotStart) / TIMING.dotDuration)),
    done: false,
  };
}
