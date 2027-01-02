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

/** Was noch fehlt. Die Tester-Beta (Kanal „beta“) blendet mehr aus als der volle Build (shell/beta.ts). */
function notYet(env: TourEnv, channel: Channel): string {
  if (channel !== "beta") return "A Based cloud. For several devices you run the server yourself.";
  return env.mac ? "The iPhone app and sharing. Macs sync only through an iCloud Drive folder." : "The iPhone app and sharing.";
}

export function tourStepText(step: Exclude<TourStepID, "start" | SetupStepID>, env: TourEnv, channel: Channel = CHANNEL): TourStepText {
  const place = env.mac ? "this Mac" : "this device";
  switch (step) {
    case "welcome":
      return {
        title: "Welcome to Based Notes",
        lead: `Notes, pages and databases on ${place}. No account needed.`,
        points: [
          { icon: "page", title: "Pages are made of blocks", keys: "/", text: "Headings, to-dos, images and databases." },
          { icon: "database", title: "Databases", text: "Pages as a table, board, list or calendar." },
          { icon: "search", title: "Find anything", keys: "Mod+K", text: "Every page and every command." },
        ],
      };
    case "data":
      return {
        title: `Your data stays on ${place}`,
        fix: { before: "Your data stays on", wrong: "our server", right: place },
        lead: "No account, no server. Nothing leaves it unless you ask.",
        points: ([
          ...(env.mac ? [] : [{ icon: "page", title: "It works without us", text: "Write and search without a connection." }] satisfies TourPoint[]),
          ...(env.mac ? [
            { icon: "history", title: "A copy before every update", text: "Your whole workspace, before it installs an update." },
            { icon: "sync", title: "Hourly backups", text: "A copy every hour and when you quit, in a folder you choose. They need the local server." },
          ] satisfies TourPoint[] : []),
          { icon: "export", title: "Export any time", text: "A page or the whole workspace, as Markdown, HTML or a Based archive." },
        ] satisfies TourPoint[]).map((p, i) => ({ ...p, clause: `§ ${i + 1}` })),
      };
    case "meetings":
      return {
        title: "Meeting notes",
        lead: "You do the talking. Recording and transcript stay on this Mac.",
        points: [
          { icon: "mic", title: "Start on any page", keys: "/", text: "Type /meet, then press Start." },
        ],
      };
    case "beta":
      return {
        title: "This is a beta",
        fix: { before: "This is", wrong: "finished", right: "a beta" },
        lead: "Mind the wet paint. Keep a copy of anything you can’t afford to lose.",
        points: [
          { icon: "close", title: "Not yet", text: notYet(env, channel) },
          { icon: "inbox", title: "Tell us what breaks", keys: "Mod+Shift+B", text: env.mac
            ? "Help → Report a Problem sends it to us in one click, or write to hello@basednotes.app."
            : "This sends a report to us in one click, or write to hello@basednotes.app." },
          ...(env.mac ? [{ icon: "restore", title: "Updates", text: "Based asks before it installs one." } satisfies TourPoint] : []),
        ],
      };
  }
}
