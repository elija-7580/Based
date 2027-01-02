// BSD-275 (Mac-Beta): Willkommensbildschirm beim ersten Start ohne Konto. Zwei Wege: aus Notion importieren (öffnet den
// Import-Dialog mit „Connect Notion directly“, BSD-217/317) oder leer starten. Beide legen die kurzen Anleitungsseiten
// unter „Welcome to Based“ an (worker/welcomeGuides.ts). AI bleibt aus; „Turn on agents“ führt nur zu Einstellungen →
// Agents (BSD-228), ohne den Willkommensbildschirm zu beenden. Steht an Stelle von Home, solange firstRun aussteht.
// BSD-436: dritter Weg „Start from a template“ – Tasks, Notes, Journal, Wiki (@based/core STARTER_TEMPLATES); legt die
// Vorlage oben unter Private an (dazu die Anleitungsseiten) und öffnet sie.
// BSD-551: davor der Einstieg in Schritten (WelcomeTour.tsx); die Wahl hier ist dessen letzter Schritt „start“. Die
// Zeile „Meeting notes“ steht jetzt im Schritt „Meeting notes“.
// #1048: „Do a first task“ führt auf drei Ziele (WelcomeGoals.tsx) und von dort in eine Arbeitsseite mit echter Aufgabe.
import { commandVisible } from "../shell/beta.js";
import { AI_OPTION, aiSetting } from "../shell/ai.js";
import { BasedButton } from "@based/ui/astryx";
import { STARTER_TEMPLATES, type StarterTemplateID } from "@based/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { sidePart } from "../shell/part.js";
import type { Route } from "../shell/router.js";
import { firstDays } from "../home/firstDays.js";
import { firstRun, type WelcomePending } from "../shell/firstRun.js";
import type { StoreClient } from "../worker/client.js";
import type { FirstGoalID, GoalAnswer, TrashedGoal } from "../worker/firstGoalList.js";
import { WELCOME_GUIDES } from "../worker/welcomeGuides.js";
import { nativeTour, nativeTourHandlers, TourProgress, TourStep, useStepSwipe, lastInputWasPointer, tourEnv } from "./WelcomeTour.js";
import { useNativeStart, type NativeStartStep } from "../mobile/nativeStart.js";
import { Desk, type FigureName, type Tone } from "./Desk.js";
import { Choice } from "./WelcomeChoice.js";
import { goalOf, GOALS_WAY, goalsOffered, goalsStep, goalWay, trashedOf, trashedStep, WelcomeGoals } from "./WelcomeGoals.js";
import { isSetupStep, stepAfter, tourSteps } from "./welcomeTourSteps.js";
import "./welcome.css";

export { meetingNotesOptionText } from "./WelcomeTour.js";

/** Erst laden, wenn jemand dort ankommt: Anbieter, Agenten und MCP braucht der übrige Einstieg nicht. */
const AiSetup = sidePart("AI setup", () => import("./AiSetup.js").then((m) => m.AiSetup));

interface Props {
  client: StoreClient;
  pending: WelcomePending;
  onOpenPage: (id: string) => void;
  onNavigate: (r: Route) => void;
  onImport: () => void;
}

const WAYS = ["notion", "empty"] as const;
type Way = (typeof WAYS)[number] | StarterTemplateID;

/** Jede Vorlage hat ihren kleinen Tisch: Wer darauf steht, zeigt, was man bekommt. */
const LOOKS: Record<StarterTemplateID, [Tone, FigureName]> = { tasks: ["sun", "tasks"], notes: ["peach", "wait"], journal: ["sky", "calendar"], wiki: ["mint", "notes"] };

/** Was auf dem letzten Schritt steht, für das Web und die iPhone-App. */
const START = {
  title: "How do you want to start?", lead: "Bring the boxes, or start fresh.", templates: "Or start from a template",
  notion: { title: "Import from Notion", detail: "From an export. Views come along when you connect Notion directly." },
  empty: () => ({ title: "Start empty", detail: `A blank workspace with ${WELCOME_GUIDES.length} short guides.` }),
  connect: { id: "connections", title: "Connect your accounts", text: "Mail, calendars and optional AI.", button: "Set up connections" },
  agents: { id: "agents", title: "AI stays off", text: "Agents write and file pages once you choose a model.", button: "Turn on agents" },
} as const;
/** Einrichten, was optional ist: Konten, sonst (ohne Verbindungen in diesem Build) nur die Agenten. */
const setupCard = () => commandVisible("connections") ? START.connect : AI_OPTION ? START.agents : undefined;

function nativeChoice(place: [number, number] | undefined, back: string | undefined, busy: boolean): NativeStartStep {
  const card = setupCard();
  return {
    id: "start", tone: "lilac", figure: "move", title: START.title, lead: START.lead, ...(place ? { place } : {}), ...(back ? { back } : {}),
    ways: [{ id: "notion", ...START.notion }, { id: "empty", ...START.empty() }, ...(goalsOffered() ? [{ ...GOALS_WAY }] : [])],
    desks: { title: START.templates, choices: STARTER_TEMPLATES.map((t) => ({ id: t.id, title: t.title, tone: LOOKS[t.id][0], figure: LOOKS[t.id][1] })) },
    ...(card ? { cards: [{ id: card.id, title: card.title, text: card.text, button: { id: card.id, label: card.button } }] } : {}),
    buttons: back ? [{ id: "back", label: "Back", quiet: true }] : [], ...(busy ? { busy: true as const } : {}),
  };
}

export function Welcome(props: Props) {
  const { client, pending, onOpenPage, onNavigate, onImport } = props;
  const [busy, setBusy] = useState(false);
  /** Die Ziele stehen offen; `back`: gerade von dort zurück, dann liegt der Fokus wieder auf ihrem Weg. */
  const [goals, setGoals] = useState<"open" | "back" | undefined>();
  /** Die Seite dieses Ziels liegt im Papierkorb; `open`: Die Frage dazu steht auf dem Schirm. */
  const [asked, setAsked] = useState<{ goal: FirstGoalID; title: string; open: boolean } | undefined>();
  // Das erste verbundene Modell schaltet AI ein; dann kommt der Schritt „team“ dazu.
  useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const env = tourEnv();
  const steps = tourSteps(env);
  // Merker aus 0.2.x (ohne Schritt) und ein Schritt, den es hier nicht gibt, landen bei der Wahl bzw. am Anfang.
  const at = pending.step && steps.includes(pending.step) ? pending.step : pending.step ? steps[0]! : "start";

  /** Schon angelegt: Ein zweiter Versuch mit einer Vorlage legt die Anleitungen nicht noch einmal an. */
  const guided = useRef(false);
  const guides = async () => {
    if (guided.current) return;
    await client.command<string[]>({ op: "addWelcomeGuides", parent: pending.page })
      .then(() => { guided.current = true; }, () => client.showNotice("Couldn’t add the short guides. Everything else is ready."));
  };

  const choose = async (how: Way) => {
    if (busy) return;
    // Der Einstieg endet erst mit einem Import, nicht schon mit dem Fenster dafür: „Close“ führt zurück zur Wahl (Astra,
    // 26.12.2026, Befund 34).
    if (how === "notion") return onImport();
    setBusy(true);
    // Kam die Vorlage nicht, bleibt die Wahl offen, statt still auf der leeren Seite zu enden (Astra, 27.12.2026, E14-021).
    let made: string | undefined;
    if (how !== "empty") {
      made = await client.command<string | undefined>({ op: "addStarterTemplate", template: how }).catch(() => undefined);
      if (!made) {
        client.showNotice(`Couldn’t create ${STARTER_TEMPLATES.find((t) => t.id === how)?.title ?? "this template"}. Choose it again or start empty.`);
        setBusy(false);
        return;
      }
    }
    await guides();
    firstRun.done();
    // Mit der Checkliste (home/firstDays.ts) endet „Start empty“ auf Home, wo sie steht, statt auf der Willkommensseite.
    if (firstDays.start() && how === "empty" && aiSetting.get()) return;
    onOpenPage(made ?? pending.page);
  };
  /**
   * #1048: Ziel wählen. Scheitert es, bleibt der Schirm stehen und der Satz sagt, woran es liegt. Liegt die Seite im
   * Papierkorb, kommt erst die Frage; `trashed` ist die Antwort darauf.
   */
  const begin = async (goal: FirstGoalID, trashed?: TrashedGoal) => {
    if (busy) return;
    setBusy(true);
    const made = await client.command<GoalAnswer>({ op: "startGoal", goal, ...(trashed ? { trashed } : {}) }).catch((e: unknown) => {
      client.showNotice(e instanceof Error && e.message ? e.message : "Couldn’t create the example. Try again.");
      return undefined;
    });
    if (!made) { setBusy(false); return; }
    if ("trashed" in made) { setAsked({ goal, title: made.trashed, open: true }); setBusy(false); return; }
    await guides();
    firstRun.done();
    firstDays.start();
    onOpenPage(made.page);
  };
  const setup = (id: string) => onNavigate(id === "connections" ? { name: "connections", setup: "welcome" } : { name: "settings", page: "agents" });

  // iPhone-App: Alle Schritte gehen auf einmal hinaus, damit der Finger den nächsten schon sieht. Ohne Tour gibt es nur die Wahl.
  const tour = pending.step ? nativeTour(env) : [];
  const last = nativeChoice(tour.length ? [steps.length, steps.length] : undefined, tour.length ? stepAfter(steps, "start", -1) : undefined, busy);
  const on = nativeTourHandlers(at, env, (s) => { if (!busy) firstRun.setStep(s); });
  const goalsOpen = at === "start" && goals === "open" && goalsOffered();
  const question = goalsOpen && asked?.open ? trashedStep(asked.title, busy) : undefined;
  const goalStep = question ?? goalsStep(busy);
  const leaveGoals = () => {
    if (busy) return;
    if (question) setAsked((a) => a && { ...a, open: false });
    else { setAsked(undefined); setGoals("back"); }
  };
  const pressGoal = (id: string) => {
    const goal = goalOf(id), trashed = trashedOf(id);
    if (id === "back") leaveGoals();
    else if (question && asked && trashed) void begin(asked.goal, trashed);
    else if (!question && goal) void begin(goal);
  };
  const goalSteps = goalsOffered() ? [goalsStep(busy), ...(question ? [question] : [])] : [];
  useNativeStart({ at: goalsOpen ? goalStep.id : at, steps: [...tour, last, ...goalSteps] }, { ...on, go: (to: string) => {
    if (!goalsOpen) on.go(to);
    else if (to === goalStep.back) leaveGoals();
  }, press: (id: string) => {
    if (goalsOpen) { pressGoal(id); return; }
    if (at === "start" && id === GOALS_WAY.id) { if (!busy) setGoals("open"); return; }
    const way = at !== "start" ? undefined : ([...WAYS, ...STARTER_TEMPLATES.map((t) => t.id)] as const).find((x) => x === id);
    if (way) void choose(way);
    else if (at === "start" && id === setupCard()?.id) setup(id);
    else on.press(id);
  } });

  if (at !== "start") {
    return (
      <div className="content welcome" data-testid="welcome">
        <div className="column">
          {isSetupStep(at) ? (
            <AiSetup key={at} step={at} steps={steps} client={client} onGo={(s) => firstRun.setStep(s)} onNavigate={onNavigate} onImport={onImport} />
          ) : <TourStep key={at} step={at} env={env} onGo={(s) => firstRun.setStep(s)} onNavigate={onNavigate} />}
        </div>
      </div>
    );
  }
  if (goalsOpen) return <WelcomeGoals key={goalStep.id} step={goalStep} {...(!question && asked ? { focus: goalWay(asked.goal) } : {})} onPress={pressGoal} />;
  return <WelcomeStart busy={busy} choose={choose} goals={goalsOffered() ? () => setGoals("open") : undefined} fromGoals={goals === "back"} setup={setup} back={pending.step ? () => { setGoals(undefined); firstRun.setStep(stepAfter(steps, "start", -1)); } : undefined} />;
}

/** Letzter Schritt: wie möchtest du anfangen? */
function WelcomeStart({ busy, choose, goals, fromGoals, setup, back }: {
  busy: boolean; choose: (how: Way) => Promise<void>; goals: (() => void) | undefined; fromGoals: boolean; setup: (id: string) => void; back: (() => void) | undefined;
}) {
  const first = useRef<HTMLButtonElement>(null);
  // BSD-620: Fokus auf der ersten Wahl (Return wählt sie); kam man mit der Maus hierher, ohne Rahmen, bis eine Taste kommt.
  const [quiet, setQuiet] = useState(lastInputWasPointer); // Review 20.11.: ohne kurzen Rahmen beim ersten Rendern
  useEffect(() => {
    setQuiet(lastInputWasPointer());
    first.current?.focus({ preventScroll: true });
  }, []);
  const steps = tourSteps(tourEnv()), swipe = useStepSwipe(undefined, back), empty = START.empty();

  return (
    <div className="content welcome" data-testid="welcome">
      <div className="column" data-testid="tour-step" data-step="start" data-quiet-focus={quiet ? "" : undefined} onKeyDown={() => setQuiet(false)} {...swipe}>
        <Desk tone="lilac" figure="move">
          {back ? <TourProgress steps={steps} at="start" /> : null}
          <h1 className="t-title">{START.title}</h1>
          <p className="t-desc welcome-lead">{START.lead}</p>
        </Desk>

        <div className="welcome-ways" role="group" aria-label={START.title}>
          <Choice {...(fromGoals ? {} : { buttonRef: first })} title={START.notion.title} description={START.notion.detail} disabled={busy} onChoose={() => void choose("notion")} />
          <Choice title={empty.title} description={empty.detail} disabled={busy} onChoose={() => void choose("empty")} />
          {goals ? <Choice {...(fromGoals ? { buttonRef: first } : {})} title={GOALS_WAY.title} description={GOALS_WAY.detail} disabled={busy} onChoose={goals} /> : null}
        </div>

        <section className="welcome-templates" aria-labelledby="welcome-templates-title">
          <h2 id="welcome-templates-title" className="t-meta welcome-templates-title">{START.templates}</h2>
          <div className="welcome-desks" role="group" aria-labelledby="welcome-templates-title">
            {STARTER_TEMPLATES.map((t) => <Choice key={t.id} title={t.title} look={LOOKS[t.id]} disabled={busy} onChoose={() => void choose(t.id)} />)}
          </div>
        </section>

        {commandVisible("connections") ? (
          <section className="welcome-ai" aria-label="Optional setup">
            <span className="welcome-choice-text">
              <strong>{START.connect.title}</strong>
              <span className="t-desc">{START.connect.text}</span>
            </span>
            <BasedButton label={START.connect.button} disabled={busy} onClick={() => setup("connections")} />
          </section>
        ) : AI_OPTION ? (
        <section className="welcome-ai" aria-labelledby="welcome-ai-title">
          <span className="welcome-choice-text">
            <strong id="welcome-ai-title">{START.agents.title}</strong>
            <span className="t-desc">{START.agents.text}</span>
          </span>
          <BasedButton label={START.agents.button} variant="secondary" onClick={() => setup("agents")} />
        </section>
        ) : null}

        {back ? <footer className="tour-actions"><BasedButton label="Back" variant="ghost" disabled={busy} onClick={back} /></footer> : null}
      </div>
    </div>
  );
}
