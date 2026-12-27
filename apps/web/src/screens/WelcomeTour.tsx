// BSD-551 (Mac-Beta): geführter Einstieg in Schritten beim ersten Start – Welcome, Your data, Meeting notes, This is a
// beta, dann die Wahl (screens/Welcome.tsx). Jeder Schritt mit „Skip“, ←/→ und Return (der Weiter-Knopf hat den
// Fokus). Hilfe → „Show Welcome Tour“ (bzw. ⌘K) öffnet ihn erneut, nur zum Lesen (WelcomeTourScreen).
// Nur vorhandene Elemente (docs/design/elements.md): BasedButton, Tastenkappe, Flächen `surface-raised` mit Kachel.
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedKeys } from "@based/ui/astryx";
import { useEffect, useRef, useState, type KeyboardEvent, type TouchEvent } from "react";
import { LogoIntro } from "../components/LogoIntro.js";
import { isTauri } from "../desktop.js";
import { Icon } from "../icons.js";
import { useTranscriptionSetup } from "../meeting/useTranscription.js";
import { downloadPercent, megabytes, type TranscribeModelChoice, type TranscriptionStep } from "../meeting/whisper.js";
import { featureVisible } from "../shell/beta.js";
import type { SetupStepID, TourStepID } from "../shell/firstRun.js";
import { AI_OPTION, aiEnabled } from "../shell/ai.js";
import { isGuest } from "../shell/guest.js";
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import type { Route } from "../shell/router.js";
import { Desk, Fix, Pen, type FigureName, type Tone } from "./Desk.js";
import { isSetupStep, skipTarget, stepAfter, tourStepText, tourSteps, type TourEnv, type TourStepText } from "./welcomeTourSteps.js";
import { nativePen, nativeTourText, useNativeStart, type NativeStartStep } from "../mobile/nativeStart.js";
import "./welcome.css";

/** Umgebung dieses Builds. Ein Test kann den Meeting-Schritt im Browser einschalten (`__basedTourMeetings`). */
/**
 * BSD-620: Kam die letzte Eingabe vom Zeiger (Maus, Trackpad)? Der Einstieg setzt den Fokus nach jedem Schritt selbst
 * (Return drückt „Continue“, im letzten Schritt steht er auf der ersten Wahl). Nach einem Mausklick soll dabei kein
 * Fokusrahmen erscheinen (elements.md Abschnitt 3) – der Fokus bleibt, nur der Rahmen ruht, bis die Tastatur kommt.
 */
// Am Telefon ist die erste Eingabe immer ein Finger, auch wenn dieses Modul erst danach geladen wird.
let pointerLast = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => { pointerLast = true; }, true);
  document.addEventListener("keydown", () => { pointerLast = false; }, true);
}
export const lastInputWasPointer = (): boolean => pointerLast;

export function tourEnv(revisit = false): TourEnv {
  const mac = isTauri();
  const force = (globalThis as { __basedTourMeetings?: unknown }).__basedTourMeetings === true;
  // Am Telefon bleibt der Einstieg kurz: Anmelden, Einfügen und Einrichten anderer Apps gehören an den Rechner.
  const ai = AI_OPTION && !isGuest() && !globalThis.matchMedia?.(PHONE_LAYOUT_QUERY).matches;
  return { mac, meetings: (mac || force) && featureVisible("meetings"), revisit, ai, team: aiEnabled() };
}

/** Fortschrittspunkte oben (nur Anzeige, nicht anklickbar). */
export function TourProgress({ steps, at }: { steps: readonly TourStepID[]; at: TourStepID }) {
  const i = steps.indexOf(at);
  return (
    <ol className="tour-dots" aria-label={`Step ${i + 1} of ${steps.length}`} data-testid="tour-progress">
      {steps.map((s) => <li key={s} aria-hidden="true" {...(s === at ? { "aria-current": "step" as const } : {})} />)}
    </ol>
  );
}

/** Am Telefon wischt man durch die Schritte. Senkrecht bleibt Rollen, vom linken Rand führt iOS zurück. */
export function useStepSwipe(next: (() => void) | undefined, back: (() => void) | undefined) {
  const from = useRef<{ x: number; y: number }>(undefined);
  return {
    onTouchStart: (e: TouchEvent) => { const t = e.touches[0]; from.current = t && e.touches.length === 1 && t.clientX > 24 ? { x: t.clientX, y: t.clientY } : undefined; },
    onTouchEnd: (e: TouchEvent) => {
      const t = e.changedTouches[0], start = from.current;
      from.current = undefined;
      if (!t || !start) return;
      const x = t.clientX - start.x;
      if (Math.abs(x) > 56 && Math.abs(x) > 2 * Math.abs(t.clientY - start.y)) (x < 0 ? next : back)?.();
    },
  };
}

interface StepProps {
  step: Exclude<TourStepID, "start" | SetupStepID>;
  env: TourEnv;
  /** zu einem anderen Schritt (Weiter, Zurück, Skip beim ersten Start) */
  onGo: (s: TourStepID) => void;
  /** nur Wiederaufruf: schließen */
  onClose?: () => void;
  onNavigate: (r: Route) => void;
}

/** Farbe des Tischs und die Figur, die darauf steht. */
const DESK: Record<StepProps["step"], [Tone, FigureName]> = { welcome: ["sun", "crew"], data: ["mint", "safe"], meetings: ["sky", "call"], beta: ["peach", "build"] };

/** Mit eingeschalteter AI handelt der erste Schritt von den Agenten. */
const agentsFirst = (step: StepProps["step"], env: TourEnv) => aiEnabled() && step === "welcome" && !env.revisit;
function textOf(step: StepProps["step"], env: TourEnv): TourStepText {
  if (!agentsFirst(step, env)) return tourStepText(step, env);
  return {
    title: "Welcome to Based",
    lead: "Your agents run the errands. You decide what gets signed.",
    points: [
      { icon: "folder", title: "Set a goal", text: "Create a project and choose which actions, data and budget the agent can use." },
      { icon: "agent", title: "Review the work", text: "Connect a model to delegate tasks. Decisions and results come back to Home." },
      { icon: "calendar", title: "Plan your day", text: "Keep tasks, meeting notes and project pages together. Connect your calendar when you’re ready." },
    ],
  };
}

/** Wohin es von einem Schritt geht. Dieselben Wege für die Knöpfe hier und in der iPhone-App. */
function tourWays(step: StepProps["step"], env: TourEnv, onGo: (s: TourStepID) => void, onClose?: () => void) {
  const steps = tourSteps(env), first = steps[0] === step, last = steps.at(-1) === step, closes = !!env.revisit && last;
  return {
    first, closes, back: first ? undefined : stepAfter(steps, step, -1), ahead: closes ? undefined : stepAfter(steps, step, 1),
    next: () => (closes ? onClose?.() : onGo(stepAfter(steps, step, 1))),
    skip: () => { const to = skipTarget(env); if (to) onGo(to); else onClose?.(); },
    nextLabel: agentsFirst(step, env) ? "Continue tour" : closes ? "Done" : "Continue", skipLabel: env.revisit ? "Close" : "Skip",
  };
}

/** Die Schritte der Tour für die iPhone-App (mobile/nativeStart.ts), in ihrer Reihenfolge und ohne die Wahl am Ende. */
export function nativeTour(env: TourEnv): NativeStartStep[] {
  const steps = tourSteps(env);
  return steps.filter((s): s is StepProps["step"] => s !== "start" && !isSetupStep(s)).map((s) => {
    const w = tourWays(s, env, () => undefined);
    return {
      id: s, tone: DESK[s][0], figure: DESK[s][1], ...nativeTourText(textOf(s, env)), place: [steps.indexOf(s) + 1, steps.length], ...(s === "welcome" ? { logo: true as const } : {}),
      ...(w.back ? { back: w.back } : {}), ...(w.ahead ? { next: w.ahead } : {}), ...(s === "data" ? { pen: nativePen("no small print") } : {}),
      buttons: [{ id: "next", label: w.nextLabel, primary: true }, ...(w.back ? [{ id: "back", label: "Back", quiet: true as const }] : []), ...(w.closes ? [] : [{ id: "skip", label: w.skipLabel, quiet: true as const }])],
    };
  });
}
/** Was ein Tipp dort bewirkt. */
export function nativeTourHandlers(at: TourStepID, env: TourEnv, onGo: (s: TourStepID) => void, onClose?: () => void) {
  const steps = tourSteps(env), w = at === "start" || isSetupStep(at) ? undefined : tourWays(at, env, onGo, onClose);
  return {
    go: (to: string) => { const s = steps.find((x) => x === to); if (s) onGo(s); },
    press: (id: string) => { if (id === "back") onGo(stepAfter(steps, at, -1)); else if (id === "next") w?.next(); else if (id === "skip") w?.skip(); },
  };
}

/** Ein Schritt des Einstiegs (alles außer der Wahl am Ende). */
export function TourStep({ step, env, onGo, onClose, onNavigate }: StepProps) {
  const steps = tourSteps(env);
  const t = textOf(step, env);
  const root = useRef<HTMLElement>(null);
  const { first, closes, next, skip, back: before, nextLabel, skipLabel } = tourWays(step, env, onGo, onClose);
  const back = () => { if (before) onGo(before); };

  // Return drückt „Continue“: der Knopf hat nach jedem Schrittwechsel den Fokus (nach einem Mausklick ohne Rahmen, BSD-620).
  // Review 20.11.: gleich beim ersten Rendern richtig – jeder Schritt ist eine neue Instanz (key={at}); mit `false` als
  // Start stand der Rahmen nach einem Mausklick bis zum Effekt kurz da (welcome.spec BSD-620 in der CI rot, lokal 3 von 6).
  const [quiet, setQuiet] = useState(lastInputWasPointer);
  useEffect(() => {
    setQuiet(lastInputWasPointer());
    root.current?.querySelector<HTMLElement>(".tour-next button")?.focus({ preventScroll: true });
  }, [step]);

  const swipe = useStepSwipe(closes ? undefined : next, back);

  const onKey = (e: KeyboardEvent) => {
    setQuiet(false);
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    if (e.key === "ArrowRight") { e.preventDefault(); next(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); back(); }
    else if (e.key === "Escape" && env.revisit) { e.preventDefault(); onClose?.(); }
  };

  return (
    <section ref={root} className="welcome-tour" aria-labelledby="tour-title" data-testid="tour-step" data-step={step} data-arrow-nav="off" data-quiet-focus={quiet ? "" : undefined} onKeyDown={onKey} {...swipe}>
      <Desk tone={DESK[step][0]} figure={DESK[step][1]}>
        <TourProgress steps={steps} at={step} />
        {step === "welcome" ? <LogoIntro /> : null}
        <h1 id="tour-title" className="t-title">{t.fix ? <Fix {...t.fix} /> : t.title}</h1>
        <p className="t-desc welcome-lead">{t.lead}</p>
      </Desk>
      {step === "meetings" ? <MeetingNotesOption /> : null}
      <ul className="tour-points">
        {t.points.map((p) => (
          <li key={p.title} className="tour-point">
            {p.clause ? <span className="clause" aria-hidden="true">{p.clause}</span> : <span className="tile" aria-hidden="true"><Icon name={p.icon} size={20} /></span>}
            <span className="welcome-choice-text">
              <span className="tour-point-title"><strong>{p.title}</strong>{p.keys ? <BasedKeys keys={p.keys} /> : null}</span>
              <span className="t-desc">{p.text}</span>
            </span>
          </li>
        ))}
      </ul>
      {step === "data" ? (
        <span className="tour-extra">{env.mac ? <BasedButton label="Set up backups" variant="secondary" onClick={() => onNavigate({ name: "settings", page: "sync" })} /> : null}<span className="grow" /><Pen text="no small print" /></span>
      ) : null}
      <footer className="tour-actions">
        {first ? null : <BasedButton label="Back" variant="ghost" onClick={back} />}
        <span className="grow" />
        {/* Ein Weg weiter, ein Weg hinaus: „Skip“ führt von jedem Schritt zur Wahl am Ende (25.12.2026). */}
        {closes ? null : <BasedButton label={skipLabel} variant="ghost" onClick={skip} />}
        <span className="tour-next"><BasedButton label={nextLabel} variant="primary" onClick={next} /></span>
      </footer>
    </section>
  );
}

/** Wiederaufruf (Hilfe → Show Welcome Tour, ⌘K): nur lesen, ohne die Wahl am Ende; legt nichts an. */
export const WelcomeTourScreen = guarded("WelcomeTourScreen", WelcomeTourScreenContent);
function WelcomeTourScreenContent({ onClose, onNavigate }: { onClose: () => void; onNavigate: (r: Route) => void }) {
  const env = tourEnv(true);
  const [step, setStep] = useState<TourStepID>("welcome");
  const s = step === "start" || isSetupStep(step) ? "welcome" : step;
  useNativeStart({ at: s, steps: nativeTour(env) }, nativeTourHandlers(s, env, setStep, onClose));
  return (
    <div className="content welcome" data-testid="welcome-tour">
      <div className="column">
        <TourStep key={s} step={s} env={env} onGo={setStep} onClose={onClose} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

/** Reine Texte (getestet): Titel und Beschreibung der Wahl „Meeting notes“ je Stand. */
export function meetingNotesOptionText(step: TranscriptionStep, o: { model?: Pick<TranscribeModelChoice, "size" | "loaded"> | undefined; problem?: string | undefined } = {}): { title: string; text: string } {
  const problem = o.problem ? ` ${o.problem}` : "";
  switch (step) {
    case "downloading": {
      const pct = o.model ? downloadPercent({ source: "catalog", installed: false, ...o.model }) : undefined;
      return { title: "Meeting notes are turning on", text: `Downloading the speech model${o.model?.size ? ` (${megabytes(o.model.size)})` : ""}…${pct === undefined ? "" : ` ${pct} %.`} You can start now; it continues in the background.` };
    }
    case "ready":
      return { title: "Meeting notes are on", text: "Type /meet on any page to record a meeting and get a transcript, made on this Mac." };
    case "no-engine":
      return { title: "Meeting notes", text: `This build of Based can't transcribe on its own yet. You can still record; set up transcription later in Settings → Meeting notes.${problem}` };
    default:
      return { title: "Meeting notes are off", text: `Turning them on downloads a speech model once (488 MB) from huggingface.co. You can also do this later in Settings → My settings → Meeting notes.${problem}` };
  }
}

/**
 * Elija 17.11.: Meeting notes beim ersten Start einschalten – ein Klick startet den lokalen Server und lädt das
 * Sprachmodell (Balanced). BSD-551: steht jetzt im Schritt „Meeting notes“; der Download läuft weiter.
 */
function MeetingNotesOption() {
  const t = useTranscriptionSetup();
  const o = meetingNotesOptionText(t.step, { model: t.choice, problem: t.problem });
  return (
    <section className="welcome-ai" aria-labelledby="welcome-meetings-title" data-testid="welcome-meetings" data-step={t.step}>
      <span className="welcome-choice-text">
        <strong id="welcome-meetings-title">{o.title}</strong>
        <span className="t-desc" aria-live="polite">{o.text}</span>
      </span>
      {t.step === "no-server" || t.step === "no-model" ? <BasedButton label="Turn on meeting notes" variant="secondary" busy={t.busy} onClick={t.turnOn} /> : null}
      {t.step === "downloading" ? <BasedButton label="Cancel" variant="ghost" onClick={() => t.act("cancel")} /> : null}
    </section>
  );
}
