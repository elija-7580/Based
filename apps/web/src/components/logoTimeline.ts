// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Logo-Intro: das B kommt von links herein, geht ein paar Schritte und bleibt mitten im Schritt stehen; das letzte Bild
// ist das Zeichen. Reine Zeitfunktion (getestet); die Ansicht steht in LogoIntro.tsx.
//
// Bewusste Ausnahme von „120/180 ms, ohne Federn“ (docs/design/README.md, Abschnitt „Logo-Intro“): ein Markenmoment,
// der einmal läuft. Die Zeiten sind deshalb eigene Werte und keine Motion-Tokens. Alle Maße im Raster des Zeichens
// (viewBox 0 0 100 100, docs/design/logo/build.mjs; dass beide gleich sind, prüft logoFiles.test.ts).

interface Leg { d: string; shoe: string; hip: readonly [number, number] }

/** Das fertige Zeichen: Körper, zwei Beine, ein Schuh. */
export const MARK: { body: string; back: Leg; front: Leg; shoe: string; legWidth: number; shoeEdge: number } = {
  body: "M21.1 62.9 29.9 7.2 62.8 12.4Q73.7 14.2 79.2 18.8Q84.7 23.3 83.5 30.9Q82.8 34.9 80.3 37.8Q77.7 40.7 72.8 41.9Q77.9 44.5 79.7 47.9Q81.4 51.4 80.7 55.8Q79.5 63.8 72.7 66.9Q65.9 70 54.6 68.3ZM61 23.8 43.8 21.1 42.1 31.9 59.3 34.7Q67.2 35.9 68 30.8L68.1 30.1Q68.9 25.1 61 23.8ZM38.6 53.8 56.5 56.7Q64.6 57.9 65.4 52.5L65.5 51.8Q66.3 46.8 58.2 45.5L40.4 42.7Z",
  back: { d: "M38.3 63.8Q35.5 78.8 19.5 79.8", shoe: "translate(16.7 80.2) rotate(56) scale(.75)", hip: [38, 64] },
  front: { d: "M58 63.8Q74.9 71.3 76.8 85.4", shoe: "translate(76.8 88.2) rotate(-16) scale(.75)", hip: [58, 64] },
  shoe: "M-5 -6L5 -6C9 -1 19 -1 20 5Q20 7 17 7L-5 7Z",
  legWidth: 6.6,
  shoeEdge: 2.4,
};

/** Weg in ganzen Schritten: so steht das B am Ende genau im Schritt des Zeichens. `stride` ist etwa die Weite der Füße. */
export const WALK = { duration: 1500, steps: 5, stride: 56, fade: 160, swingBack: -58, swingFront: 52, lift: 3 } as const;

/** Ab hier steht das Zeichen still. */
export const LOGO_INTRO_DONE = WALK.duration;

export interface LogoIntroFrame {
  /** Abstand zum Ziel, links davon negativ */
  x: number;
  /** Heben des Körpers bei gekreuzten Beinen, nach oben negativ */
  y: number;
  /** Drehung der Beine um die Hüfte in Grad, 0 = wie im Zeichen */
  back: number;
  front: number;
  opacity: number;
  done: boolean;
}

/** Das Bild zum Zeitpunkt `t` (ms seit Start). Ab `LOGO_INTRO_DONE` das ruhende Zeichen. */
export function logoIntroFrame(t: number): LogoIntroFrame {
  if (!(t < LOGO_INTRO_DONE)) return { x: 0, y: 0, back: 0, front: 0, opacity: 1, done: true };
  const k = Math.max(0, t) / WALK.duration;
  // gleichmäßiger Gang, der am Ende ausläuft; die Beine hängen am Weg, damit die Füße nicht rutschen
  const way = 1 - (1 - k) ** 1.7;
  const crossed = (1 - Math.cos(2 * Math.PI * way * WALK.steps)) / 2;
  return {
    x: (way - 1) * WALK.steps * WALK.stride,
    y: -crossed * WALK.lift,
    back: crossed * WALK.swingBack,
    front: crossed * WALK.swingFront,
    opacity: Math.min(1, Math.max(0, t) / WALK.fade),
    done: false,
  };
}
