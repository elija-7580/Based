// BSD-275 (Mac-Beta): Willkommensbildschirm beim ersten Start ohne Konto. Zwei Wege: aus Notion importieren (öffnet den
// Import-Dialog mit „Connect Notion directly“, BSD-217/317) oder leer starten. Beide legen die kurzen Anleitungsseiten
// unter „Welcome to Based“ an (worker/welcomeGuides.ts). AI bleibt aus; „Turn on agents“ führt nur zu Einstellungen →
// Agents (BSD-228), ohne den Willkommensbildschirm zu beenden. Steht an Stelle von Home, solange firstRun aussteht.
// BSD-436: dritter Weg „Start from a template“ – Tasks, Notes, Journal, Wiki (@based/core STARTER_TEMPLATES); legt die
// Vorlage oben unter Private an (dazu die Anleitungsseiten) und öffnet sie.
// BSD-551: davor der Einstieg in Schritten (WelcomeTour.tsx); die Wahl hier ist dessen letzter Schritt „start“. Die
// Zeile „Meeting notes“ steht jetzt im Schritt „Meeting notes“.
import { commandVisible } from "../shell/beta.js";
import { AI_OPTION } from "../shell/ai.js";
import { BasedButton } from "@based/ui/astryx";
import { STARTER_TEMPLATES, type StarterTemplateID } from "@based/core";
import { useEffect, useRef, useState, type Ref } from "react";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import { firstRun, type WelcomePending } from "../shell/firstRun.js";
import { keyLabel } from "../shell/keyHints.js";
import type { StoreClient } from "../worker/client.js";
import { WELCOME_GUIDES } from "../worker/welcomeGuides.js";
import { TourProgress, TourStep, useStepSwipe, lastInputWasPointer, tourEnv } from "./WelcomeTour.js";
import { Desk, Figure, type FigureName, type Tone } from "./Desk.js";
import { stepAfter, tourSteps } from "./welcomeTourSteps.js";
import "./welcome.css";

export { meetingNotesOptionText } from "./WelcomeTour.js";

interface Props {
  client: StoreClient;
  pending: WelcomePending;
  onOpenPage: (id: string) => void;
  onNavigate: (r: Route) => void;
  onImport: () => void;
}

type Way = "notion" | "empty" | StarterTemplateID;

/** Jede Vorlage hat ihren kleinen Tisch: Wer darauf steht, zeigt, was man bekommt. */
const LOOKS: Record<StarterTemplateID, [Tone, FigureName]> = { tasks: ["sun", "tasks"], notes: ["peach", "wait"], journal: ["sky", "calendar"], wiki: ["mint", "notes"] };

/** Ein Weg hinein: eine Zeile mit Linie wie in den Schritten davor, der Pfeil sagt, dass sie weiterführt. Mit `look`
    eine Vorlage: ein kleiner Tisch mit Namen und Figur. */
function Choice({ title, description, look, disabled, onChoose, buttonRef }: {
  title: string; description?: string; look?: [Tone, FigureName]; disabled: boolean; onChoose: () => void; buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={buttonRef} type="button" className={look ? "welcome-template" : "welcome-choice"} disabled={disabled} onClick={onChoose}
      {...(look ? { "data-tone": look[0], "data-theme": "light" } : {})}>
      {look ? <><strong>{title}</strong><Figure name={look[1]} /></> : <>
        <span className="welcome-choice-text">
          <strong>{title}</strong>
          <span className="t-desc">{description}</span>
        </span>
        <span className="welcome-choice-way" aria-hidden="true"><Icon name="chevron" size={20} /></span>
      </>}
    </button>
  );
}

export function Welcome(props: Props) {
  const env = tourEnv();
  const steps = tourSteps(env);
  // Merker aus 0.2.x (ohne Schritt) und ein Schritt, den es hier nicht gibt, landen bei der Wahl bzw. am Anfang.
  const at = props.pending.step && steps.includes(props.pending.step) ? props.pending.step : props.pending.step ? steps[0]! : "start";
  if (at !== "start") {
    return (
      <div className="content welcome" data-testid="welcome">
        <div className="column">
          <TourStep key={at} step={at} env={env} onGo={(s) => firstRun.setStep(s)} onNavigate={props.onNavigate} />
        </div>
      </div>
    );
  }
  return <WelcomeStart {...props} back={props.pending.step ? () => firstRun.setStep(stepAfter(steps, "start", -1)) : undefined} />;
}

/** Letzter Schritt: wie möchtest du anfangen? */
function WelcomeStart({ client, pending, onOpenPage, onNavigate, onImport, back }: Props & { back: (() => void) | undefined }) {
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  // BSD-620: Fokus auf der ersten Wahl (Return wählt sie); kam man mit der Maus hierher, ohne Rahmen, bis eine Taste kommt.
  const [quiet, setQuiet] = useState(lastInputWasPointer); // Review 20.11.: ohne kurzen Rahmen beim ersten Rendern
  useEffect(() => {
    setQuiet(lastInputWasPointer());
    first.current?.focus({ preventScroll: true });
  }, []);
  const steps = tourSteps(tourEnv()), swipe = useStepSwipe(undefined, back);

  const guides = () => client.command<string[]>({ op: "addWelcomeGuides", parent: pending.page }).catch(() => [] as string[]);

  const choose = async (how: Way) => {
    if (busy) return;
    // Der Einstieg endet erst mit einem Import, nicht schon mit dem Fenster dafür: „Close“ führt zurück zur Wahl (Astra,
    // 26.12.2026, Befund 34).
    if (how === "notion") return onImport();
    setBusy(true);
    await guides();
    const made = how === "empty" ? undefined
      : await client.command<string | undefined>({ op: "addStarterTemplate", template: how }).catch(() => undefined);
    firstRun.done();
    onOpenPage(made ?? pending.page);
  };

  return (
    <div className="content welcome" data-testid="welcome">
      <div className="column" data-testid="tour-step" data-step="start" data-quiet-focus={quiet ? "" : undefined} onKeyDown={() => setQuiet(false)} {...swipe}>
        <Desk tone="lilac" figure="move">
          {back ? <TourProgress steps={steps} at="start" /> : null}
          <h1 className="t-title">How do you want to start?</h1>
          <p className="t-desc welcome-lead">Moving in from Notion? Bring the boxes. Or start fresh.</p>
        </Desk>

        <div className="welcome-ways" role="group" aria-label="How do you want to start?">
          <Choice buttonRef={first} title="Import from Notion" description="Pages, databases and relations from your Notion export. Views come along when you connect Notion directly." disabled={busy} onChoose={() => void choose("notion")} />
          <Choice title="Start empty" description={`A blank workspace with ${WELCOME_GUIDES.length} short guides: ${guideList()}.`} disabled={busy} onChoose={() => void choose("empty")} />
        </div>

        <section className="welcome-templates" aria-labelledby="welcome-templates-title">
          <h2 id="welcome-templates-title" className="t-meta welcome-templates-title">Or start from a template</h2>
          <div className="welcome-desks" role="group" aria-labelledby="welcome-templates-title">
            {STARTER_TEMPLATES.map((t) => <Choice key={t.id} title={t.title} look={LOOKS[t.id]} disabled={busy} onChoose={() => void choose(t.id)} />)}
          </div>
        </section>

        {commandVisible("connections") ? (
          <section className="welcome-ai" aria-label="Optional setup">
            <span className="welcome-choice-text">
              <strong>Connect your accounts</strong>
              <span className="t-desc">Set up mail, calendars and optional AI. You can skip any step and come back from Connections.</span>
            </span>
            <BasedButton label="Set up connections" disabled={busy} onClick={() => onNavigate({ name: "connections", setup: "welcome" })} />
          </section>
        ) : AI_OPTION ? (
        <section className="welcome-ai" aria-labelledby="welcome-ai-title">
          <span className="welcome-choice-text">
            <strong id="welcome-ai-title">AI stays off</strong>
            <span className="t-desc">Agents can write and file pages for you after you turn them on and choose a model.</span>
          </span>
          <BasedButton label="Turn on agents" variant="secondary" onClick={() => onNavigate({ name: "settings", page: "agents" })} />
        </section>
        ) : null}

        <footer className="tour-actions">
          {back ? <BasedButton label="Back" variant="ghost" disabled={busy} onClick={back} /> : null}
          <p className="t-desc welcome-foot">Your workspace is saved on this device. You can import more later{globalThis.matchMedia?.(PHONE_LAYOUT_QUERY).matches ? "" : ` with ${keyLabel("N")}`}.</p>
        </footer>
      </div>
    </div>
  );
}

/** „Basics, Databases, Keyboard, Your data and Everything in Based“ */
function guideList(): string {
  const t = WELCOME_GUIDES.map((g) => g.title);
  return t.length < 2 ? t.join("") : `${t.slice(0, -1).join(", ")} and ${t.at(-1)}`;
}
