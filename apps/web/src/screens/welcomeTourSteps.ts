// BSD-551 (Mac-Beta): der geführte Einstieg beim ersten Start – welche Schritte es gibt und was darin steht. Reine
// Daten (getestet in welcomeTourSteps.test.ts), die Darstellung liegt in WelcomeTour.tsx. Texte englisch und kurz, ohne
// Gedankenstriche. Kein Wort über AI: auf beta gibt es sie nicht, und der Einstieg ist für Tester.
import type { IconName } from "../icons.js";
import { CHANNEL, type Channel } from "../shell/beta.js";
import type { PenText } from "./Desk.js";
import { SETUP_STEPS, type SetupStepID, type TourStepID } from "../shell/firstRun.js";

export interface TourEnv {
  /** Mac-App (Tauri): Menü, Updates, Sicherung vor dem Update, lokaler Server für Backups und Meeting-Notizen */
  mac: boolean;
  /** Schritt „Meeting notes“ zeigen (Mac-App und Meetings auf diesem Kanal nicht ausgeblendet) */
  meetings: boolean;
  /** erneut geöffnet (Hilfe → Show Welcome Tour): ohne die Wahl am Ende, legt nichts an */
  revisit?: boolean;
  /** Schritte zum Einrichten mit KI zeigen (Build mit AI, eigener Workspace, kein Telefon). */
  ai?: boolean;
  /** AI ist an: es gibt Agenten, also auch den Schritt „team“. */
  team?: boolean;
}

export interface TourPoint {
  icon: IconName;
  /** Absatz eines Vertrags („§ 1“) statt des Icons */
  clause?: string;
  title: string;
  text: string;
  /** Tastenkürzel in der Schreibweise des Registers („Mod+K“), als Tastenkappe neben dem Titel */
  keys?: string;
}

export interface TourStepText {
  title: string;
  /** gedruckt und mit dem Kugelschreiber berichtigt; zusammen gelesen ergibt es `title` */
  fix?: { before: string; wrong: string; right: PenText };
  lead: string;
  points: TourPoint[];
}

/** Die Schritte in Reihenfolge. Wiederaufruf: ohne „start“. Die fertige App (Kanal „stable“) sagt nicht „This is a beta“. */
export function tourSteps(env: TourEnv, channel: Channel = CHANNEL): TourStepID[] {
  return (["welcome", "data", "meetings", ...SETUP_STEPS, "beta", "start"] as const).filter((s) =>
    (!isSetupStep(s) || (env.ai && !env.revisit && (s !== "team" || env.team))) && (s !== "meetings" || env.meetings) && (s !== "start" || !env.revisit) && (s !== "beta" || channel !== "stable"));
}

export const isSetupStep = (s: TourStepID): s is SetupStepID => (SETUP_STEPS as readonly TourStepID[]).includes(s);

/** Nächster bzw. voriger Schritt; am Rand bleibt es stehen. Unbekannter Schritt (z. B. Meetings jetzt ausgeblendet): Anfang. */
export function stepAfter(steps: readonly TourStepID[], at: TourStepID, delta: 1 | -1): TourStepID {
  const i = steps.indexOf(at);
  if (i < 0) return steps[0]!;
  return steps[Math.min(steps.length - 1, Math.max(0, i + delta))]!;
}

/** Wo „Skip“ hinführt: beim ersten Start zur Wahl, beim Wiederaufruf schließt er (undefined). */
export function skipTarget(env: TourEnv): TourStepID | undefined {
  return env.revisit ? undefined : "start";
}

/**
 * Was „In this beta“ und „Not yet“ sagen. Teilen, Mail, Kalender und Sync über den eigenen Server gibt es nur im vollen
 * Build; die Tester-Beta (Kanal „beta“) blendet sie aus (shell/beta.ts).
 */
function scope(env: TourEnv, channel: Channel): { now: string; notYet: string } {
  const pages = ["Pages", "databases", "import from Notion and other apps", "export", env.mac ? "tabs and windows" : "tabs", ...(env.meetings ? ["meeting notes"] : [])];
  if (channel === "beta") return {
    now: `${list(pages)}.`,
    notYet: env.mac
      ? "The iPhone app and sharing. Sync between your Macs works only through an iCloud Drive folder for now."
      : "The iPhone app and sharing.",
  };
  return {
    now: `${list([...pages, "tasks", "a calendar"])}. With your own Based server also mail, sharing and sync between devices.`,
    notYet: "A Based cloud. To use Based on several devices, you run the server yourself.",
  };
}

export function tourStepText(step: Exclude<TourStepID, "start" | SetupStepID>, env: TourEnv, channel: Channel = CHANNEL): TourStepText {
  const place = env.mac ? "this Mac" : "this device";
  switch (step) {
    case "welcome":
      return {
        title: "Welcome to Based Notes",
        lead: `A workspace for notes, pages and databases. It runs on ${place} and needs no account.`,
        points: [
          { icon: "page", title: "Pages are made of blocks", keys: "/", text: "Type / on an empty line to add a heading, a to-do, an image or a database." },
          { icon: "database", title: "Databases", text: "Collect pages with properties and see them as a table, board, list or calendar." },
          { icon: "search", title: "Find anything", keys: "Mod+K", text: "Search every page and run commands from one place." },
        ],
      };
    case "data":
      return {
        title: `Your data stays on ${place}`,
        fix: { before: "Your data stays on", wrong: "our server", right: place },
        lead: `No account and no server. Your workspace is a file on ${place}, and nothing leaves it unless you ask.`,
        points: ([
          ...(env.mac ? [] : [{ icon: "page", title: "It works without us", text: "You can write, sort and search without a connection." }] satisfies TourPoint[]),
          ...(env.mac ? [
            { icon: "history", title: "A copy before every update", text: "Based saves your whole workspace before it installs an update." },
            { icon: "sync", title: "Hourly backups", text: "Turn on the local server in Settings → Sync & server and let this app sync with it. Based then backs up every hour and when you quit, to a folder you choose." },
          ] satisfies TourPoint[] : []),
          { icon: "export", title: "Export any time", text: "Export a page or the whole workspace as Markdown, HTML or a Based archive." },
        ] satisfies TourPoint[]).map((p, i) => ({ ...p, clause: `§ ${i + 1}` })),
      };
    case "meetings":
      return {
        title: "Meeting notes",
        lead: "You do the talking, Based takes the minutes. Recording and transcript stay on this Mac.",
        points: [
          { icon: "mic", title: "Start on any page", keys: "/", text: "Type /meet and press Start. After Stop you get the transcript; click a line to hear that moment." },
        ],
      };
    case "beta":
      return {
        title: "This is a beta",
        fix: { before: "This is", wrong: "finished", right: "a beta" },
        lead: "Mind the wet paint: most of Based is here, some things are still missing. Keep a copy of anything you can’t afford to lose.",
        points: [
          { icon: "check", title: "In this beta", text: scope(env, channel).now },
          { icon: "close", title: "Not yet", text: scope(env, channel).notYet },
          { icon: "inbox", title: "Tell us what breaks", keys: "Mod+Shift+B", text: env.mac
            ? "Help → Report a Problem sends it to us in one click, or write to hello@basednotes.app."
            : "This sends a report to us in one click, or write to hello@basednotes.app." },
          ...(env.mac ? [{ icon: "restore", title: "Updates", text: "Based checks for updates on its own and asks before it installs one." } satisfies TourPoint] : []),
        ],
      };
  }
}

/** „a, b and c“ */
function list(items: readonly string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
