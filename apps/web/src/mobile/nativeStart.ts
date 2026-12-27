// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der erste Start in der iPhone-App: die erste Frage, das Öffnen eines vorhandenen Workspace, die Tour und die Wahl am
// Ende. Hier steht, wie ein Schritt beschrieben wird; was er tut, entscheiden weiter WorkspaceStart.tsx, WelcomeTour.tsx
// und Welcome.tsx. Gezeichnet wird er über allem anderen (apps/mobile/ios/App/Screens/StartScreen.swift), denn die erste
// Frage kommt, bevor es Leisten oder einen Bereich gibt.
import { flushSync } from "react-dom";
import { useLayoutEffect, useState } from "react";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import type { FigureName, PenText, Tone } from "../screens/Desk.js";
import type { TourPoint, TourStepText } from "../screens/welcomeTourSteps.js";
import { keepPart, nativeScreens, useNativePart, type NativeButton, type NativeHandlers } from "./nativeScreens.js";
import { systemSymbol } from "./systemSymbols.js";

export interface NativeStartField {
  id: string; label: string; value: string; placeholder?: string; hint?: string; disabled?: true;
  /** Tastatur, und womit iOS das Feld ausfüllen darf. */
  keys?: "url" | "email" | "secret" | "code"; fill?: "username" | "password" | "new-password" | "one-time-code";
  /** Kam dazu, weil es jetzt gebraucht wird: bekommt die Tastatur. */ focus?: true;
}
/** Ein Schritt: ein Tisch in seiner Farbe, seine Figur, darunter was es zu lesen oder zu tun gibt. */
export interface NativeStartStep {
  id: string; tone: Tone; figure: FigureName; title: string; lead: string; logo?: true;
  /** Die erste Frage steht ganz auf dem Tisch, ohne Papier darunter. */ whole?: true;
  /** Gedrucktes durchgestrichen, daneben von Hand, was stimmt. `title` sagt dasselbe zum Vorlesen. */
  fix?: { before: string; wrong: string; pen: string };
  /** Der wievielte von wie vielen (Punkte oben). */ place?: [at: number, of: number];
  /** Schritte daneben: Dorthin führt auch der Finger (`go`). */ back?: string; next?: string;
  points?: { title: string; text: string; symbol?: string; clause?: string }[];
  /** Anmerkung von Hand unter den Punkten. */ pen?: { name: string; label: string };
  /** Wege als Zeilen mit Pfeil, Vorlagen als kleine Tische. Beide melden `press`. */
  ways?: { id: string; title: string; detail: string }[];
  desks?: { title: string; choices: { id: string; title: string; tone: Tone; figure: FigureName }[] };
  cards?: { id: string; title: string; text: string; button: NativeButton }[];
  fields?: NativeStartField[]; /** Die Zahl, die man am anderen Gerät antippt. */ code?: { value: string; text: string };
  /** Leise Wege neben den Feldern. */ tools?: NativeButton[]; /** Ein Kopplungslink lässt sich einfügen (`link`) oder scannen (`scan` sagt, ob es einer war). */ link?: true;
  status?: string; error?: string; /** Zählt die Fehler: Derselbe Satz noch einmal ist ein neuer und wird wieder gemeldet. */ tries?: number; foot?: string; buttons: NativeButton[]; busy?: true;
}
export interface NativeStart { at: string; steps: NativeStartStep[] }

/** Name der Zeichnung in StartPaths.swift. */
const penName = (text: PenText) => text.replaceAll(" ", "-");

/** Was Titel, Satz und Punkte eines Schritts der Tour sagen. */
export function nativeTourText(t: TourStepText): Pick<NativeStartStep, "title" | "lead" | "fix" | "points"> {
  const point = (p: TourPoint) => {
    const symbol = p.clause ? undefined : systemSymbol(p.icon);
    return { title: p.title, text: p.text, ...(p.clause ? { clause: p.clause } : symbol ? { symbol } : {}) };
  };
  return { title: t.title, lead: t.lead, ...(t.fix ? { fix: { before: t.fix.before, wrong: t.fix.wrong, pen: penName(t.fix.right) } } : {}), points: t.points.map(point) };
}
export const nativePen = (text: PenText) => ({ name: penName(text), label: text });

/** Der erste Start als Schirm der Hülle; `true`, solange sie ihn zeichnet. Versteht sie ihn nicht, bleibt der des Webs stehen. */
export function useNativeStart(model: NativeStart, on: NativeHandlers): boolean {
  const phone = useIsPhone(), [failed, setFailed] = useState(false);
  const drawn = phone && !failed && nativeScreens();
  // Sofort übernommen: Kommen zwei Buchstaben in einem Zug, sähe der zweite aus wie eingefügt, und das Feld leerte sich.
  const { set } = on, typed = set ? { ...on, set: (...v: Parameters<typeof set>) => { let said: unknown; flushSync(() => { said = set(...v); }); return said ?? null; } } : on;
  useNativePart("start", drawn ? model : undefined, typed, () => setFailed(true));
  // Liegt einmal ein Fenster des Webs darüber, soll dahinter nicht die alte Fassung stehen, nur ihr Tisch (welcome.css).
  useLayoutEffect(() => {
    if (!drawn) return;
    const root = document.documentElement;
    root.setAttribute("data-native-start", "");
    return () => root.removeAttribute("data-native-start");
  }, [drawn]);
  return drawn;
}

/** Ein Schritt, auf den niemand mehr antwortet: Er steht noch da, aber nichts darin tut etwas. */
export function heldStep({ back: _, next: __, link: ___, ...s }: NativeStartStep): NativeStartStep {
  const off = { disabled: true as const };
  return {
    ...s, busy: true, ...(s.fields ? { fields: s.fields.map((f) => ({ ...f, ...off })) } : {}), ...(s.tools ? { tools: s.tools.map((t) => ({ ...t, ...off })) } : {}),
    // Auf der ersten Taste dreht sich das Zeichen, die übrigen treten zurück.
    buttons: s.buttons.map((b) => (b.primary ? b : { ...b, ...off })),
  };
}
let release: (() => void) | undefined;
/** Die Frage ist beantwortet, der Workspace lädt noch: Der Schritt bleibt beschäftigt stehen, statt einer leeren Fläche Platz zu machen. */
export function holdNativeStart() {
  release = keepPart("start", (m) => ({ ...m, steps: m.steps.map((s) => s.id === m.at ? heldStep(s) : s) }));
}
/** Der Workspace steht. Führt inzwischen die Tour den Teil weiter, geschieht nichts. */
export function releaseNativeStart() { release?.(); release = undefined; }
