// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Läufe, die an etwas Vorübergehendem scheitern (Netz, Überlast, Kontingent, Neustart), von selbst wiederholen.
// Bedingung ist immer der gespeicherte Nachweis, dass noch kein Schreibwerkzeug begonnen hat (`writeTracking`,
// `writeAttempt`): dieselbe Grenze, die auch „Try again“ von Hand zieht (`retryBlock`). Regeln und Zeiten stehen in
// docs/architecture/automation-reliability.md.
import { retryBlock } from "./activity.js";
import { isConversationTurn } from "./conversation.js";
import { isTimeZone, zonedTime } from "./schedule.js";
import { fromMs, isServerOwner, toMs, type RunData } from "./records.js";

export type FailureKind = "temporary" | "limit" | "signIn" | "permanent";

/** Pausen in Sekunden, je Versuch. Danach bleibt der Lauf gescheitert und meldet sich. */
export const TEMPORARY_PAUSES = [60, 300, 1800] as const;
/** Kontingente der Abos füllen sich erst nach Stunden: seltener, dafür länger. */
export const LIMIT_PAUSES = [1800, 3600, 3600, 7200, 7200] as const;
/**
 * Anmeldung der CLI abgelehnt: ein zweiter Blick, weil sich Anmeldungen erneuern, während ein anderer Lauf sie benutzt
 * (Morning Briefing am 17.12.2026). Danach braucht es einen Menschen. Nur für Routinen: Wer gerade selbst einen
 * Auftrag gibt, soll sofort lesen, dass er sich anmelden muss.
 */
export const SIGN_IN_PAUSES = [300] as const;
/** Unterbrochen (Neustart, Update): beim ersten Mal gleich weiter, danach wie andere vorübergehende Fehler. */
export const INTERRUPTED = "Interrupted — Based was closed while this ran.";
/**
 * Dasselbe für einen Lauf am Server (Abnahme Runde 2, 22.12.2026): dort war nicht die App zu, sondern der Server
 * wurde neu gestartet oder ist abgestürzt. Behandelt wird beides gleich.
 */
export const INTERRUPTED_SERVER = "Interrupted — the server restarted while this ran.";
export const isInterrupted = (message: string) => message === INTERRUPTED || message === INTERRUPTED_SERVER;
/** Der passende Satz: nach dem, der den Lauf zuletzt gehalten hat (Kennung des Lease), sonst nach dem, der ihn abschließt. */
export const interruptedText = (owner: string | undefined) => (owner !== undefined && isServerOwner(owner) ? INTERRUPTED_SERVER : INTERRUPTED);

// Was sich durch Warten nicht ändert, zuerst: Guthaben, Anmeldung, eigene Grenzen, abgelehnte Freigaben.
const PERMANENT = /^stopped\b|^run timed out|insufficient_quota|credit balance|billing|payment|not signed in|not installed|unauthorized|\b40[0134]\b|invalid[ _]api|no model is set up|approv|permission|no longer (?:exists|active|available)/i;
const SIGN_IN = /login missing or expired/i;
const LIMIT = /usage limit|session limit|weekly limit|limit reached|(?:hit|reached) your .*limit|out of .*usage|quota/i;
const TEMPORARY = /\bHTTP (?:408|409|425|429|5\d\d)\b|\b(?:429|500|502|503|504|529)\b|overloaded|rate.?limit|too many (?:requests|open sessions)|temporarily|fetch failed|failed to fetch|load failed|network|socket hang up|connection (?:closed|reset|error|refused)|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|timed? ?out|terminated|session ended|session is (?:closed|failed)|could not start|exited|internal error/i;

/** Ein unbekannter Fehler gilt als dauerhaft: lieber melden als Geld für dieselbe falsche Anfrage ausgeben. */
export function failureKind(message: string): FailureKind {
  if (isInterrupted(message)) return "temporary";
  if (SIGN_IN.test(message)) return "signIn";
  if (PERMANENT.test(message)) return "permanent";
  if (LIMIT.test(message)) return "limit";
  return TEMPORARY.test(message) ? "temporary" : "permanent";
}

/**
 * „You've hit your limit · resets 9pm (Europe/Zurich)“ → genau dann weiter, statt blind zu warten. Nur mit Zeitzone,
 * weil die Uhr des Servers eine andere sein kann; Angaben ohne sie fallen auf die Pausen zurück.
 */
export function limitReset(message: string, nowMs: number): number | undefined {
  const m = /resets (?:at )?(\d{1,2})(?::(\d{2}))? ?(am|pm)? ?\(([A-Za-z_]+(?:\/[A-Za-z_+-]+)*)\)/i.exec(message);
  if (!m || !isTimeZone(m[4]!)) return undefined;
  const hour = m[3] ? Number(m[1]) % 12 + (m[3].toLowerCase() === "pm" ? 12 : 0) : Number(m[1]);
  const minute = Number(m[2] ?? 0);
  if (hour > 23 || minute > 59) return undefined;
  for (const day of [-1, 0, 1]) {
    const d = new Date(nowMs + day * 86_400_000);
    const at = zonedTime(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, minute, m[4]!);
    if (at > nowMs) return at;
  }
  return undefined;
}

/** Älter als ein Tag: das Ergebnis erwartet niemand mehr (gleiche Grenze wie bei Aufträgen von Home). */
const MAX_AGE_SECONDS = 24 * 3600;

export interface AutoRetry {
  /** Frühester Beginn, Swift-Sekunden wie alle Zeiten im Record. */
  retryAt: number;
  autoRetries: number;
}

/** Nächster Versuch für einen gescheiterten Lauf, oder `undefined`, wenn ein Mensch entscheiden muss. */
export function autoRetry(run: RunData, message: string, nowMs: number): AutoRetry | undefined {
  if (run.kind !== "schedule" && run.kind !== "subagent" && !isConversationTurn(run)) return undefined;
  // Je Stand höchstens eine bezahlte unabhängige Prüfung. Nach einem Abbruch entscheidet ein Mensch.
  if (run.review) return undefined;
  // Eine erteilte Freigabe gilt genau einmal; ein neuer Versuch bräuchte eine neue.
  if (retryBlock(run) || run.resume || run.approval || run.pendingEffect || run.grantedCall || run.squadQuestion && !run.squadQuestion.answer) return undefined;
  if (fromMs(nowMs) - run.startedAt > MAX_AGE_SECONDS) return undefined;
  const kind = failureKind(message);
  if (kind === "permanent" || (kind === "signIn" && run.kind !== "schedule")) return undefined;
  const tries = run.autoRetries ?? 0;
  const pauses = kind === "limit" ? LIMIT_PAUSES : kind === "signIn" ? SIGN_IN_PAUSES : TEMPORARY_PAUSES;
  if (tries >= pauses.length) return undefined;
  const reset = kind === "limit" ? limitReset(message, nowMs) : undefined;
  // Zwei Minuten Luft: die Uhren von Anbieter und Server gehen nicht gleich.
  if (reset !== undefined) return { retryAt: fromMs(reset) + 120, autoRetries: tries + 1 };
  const pause = isInterrupted(message) && tries === 0 ? 0 : pauses[tries]!;
  return { retryAt: fromMs(nowMs) + pause, autoRetries: tries + 1 };
}

/** Wartet dieser eingereihte Lauf noch auf seinen nächsten Versuch? */
export const retryWaits = (run: RunData, nowMs: number): boolean => run.status === "queued" && typeof run.retryAt === "number" && run.retryAt > fromMs(nowMs);

/** Der wievielte Versuch eines Laufs (von Hand und von selbst wiederholt): Jeder wird für sich vergeben. */
export const runAttempt = (run: Pick<RunData, "retryCount" | "autoRetries">): string => `${run.retryCount ?? 0}.${run.autoRetries ?? 0}`;

/**
 * Wer einen Lauf ausführt, wenn der Server es nicht selbst tut (Gerät: `AgentRunner`, Server: apps/server/src/run-claims.ts):
 * 1. Nur ein Gerät, das ihn ausführen kann (`canStart`). Die anderen legen ihn höchstens an (`RUN_NEW`).
 * 2. Gefragt wird immer, auch nach einer Freigabe und bevor ein Gerät einen fremden Lauf für verlassen erklärt. Der Server
 *    vergibt je Lauf und Schritt (`runStep`) eine Zusage, nie für einen älteren Versuch oder solange ein anderer daran arbeitet.
 * 3. Ob eine Lease noch gilt, sagt die Uhr des Servers, nie die eines Geräts.
 * 4. Ein erlaubter Aufruf wird einmal vergeben. Meldet sich, wer ihn hat, nicht mehr, endet der Lauf mit „kein bestätigtes
 *    Ergebnis“ (`APPROVED_UNCONFIRMED`), statt ein zweites Mal zu wirken oder still zu warten.
 */
export const RUN_NEW = "new";
export const APPROVED_UNCONFIRMED = "The approved action has no confirmed result. Check the outcome before trying again.";
/** Versuch, nach Freigabe die Kennung der Frage. Ältere Fragen haben nur die Aufrufkennung und den Verbrauch. */
export const runStep = (run: Pick<RunData, "retryCount" | "autoRetries" | "resume"> & Partial<Pick<RunData, "usage">>): string => runAttempt(run)
  + (run.resume ? ` ${run.usage?.outputTokens ?? 0} ${(run.resume.scope?.id || run.resume.callID).slice(-100)}` : "");

/** Zustand für Karten und Listen, z. B. „Tries again 07:05“ (Uhrzeit des anzeigenden Geräts). */
export function retryText(run: RunData): string {
  const at = new Date(toMs(run.retryAt ?? 0));
  return `Tries again ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}
