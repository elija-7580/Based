// BSD-195 / ADR 0013 Teil 1: der Auftrag. Jede Eingabe an den Hauptagenten wird ZUERST ein Record (auch offline),
// erst danach wird geplant. Die Zustandsmaschine ist rein (kein Store, keine Uhr): `transition(task, event, at)`
// liefert den neuen Auftrag oder wirft bei einem unerlaubten Übergang.
//
//   received → understanding → (question) → proposal | executing → done
//                                                         └→ delegated → question (Ergebnis prüfen)
//                     │                          │          └→ failed (Try again → received)
//                     └ zweimal ungültiger Plan → filed (als Notiz abgelegt; Try again → received)
//   done → undone (Undo)
//
// Format im Store (ADR 0002: unbekannte Felder bleiben erhalten):
//   { type: "agentTask", parent: "w", text: <Eingabe, gekürzt>, props: { task: TaskData } }
import { z } from "zod";
import { jsonValue, schema, type Stamp } from "@based/core";
import type { ValidPlan } from "./plan.js";
import { TASK_STATES, type TaskState } from "./taskState.js";

export const TASK_TYPE = "agentTask";

// Direkt weitergereicht: Wer nur die Zustände liest (Seitenleiste, Listen), lädt zod nicht mit.
export { GITHUB_TRIAGE, isFinished, needsUser, needsWork, TASK_STATES, untouchedIssue, waitsForUser } from "./taskState.js";
export type { TaskState };

export type Decision = "auto" | "propose" | "ask" | "deny";

/** Eintrag im Verlauf eines Auftrags (aufklappbar an der Karte). `at` = Swift-Sekunden wie im Store. */
export interface TaskLogEntry {
  at: number;
  text: string;
}

/** Was die Karte für Undo braucht: je berührtem Record der Stand davor und der Stempel danach. */
export interface UndoEntry {
  key: string;
  /** Record vor dem Plan (`null`: neu angelegt). */
  before: unknown;
  /** Stempel nach dem Plan als Text (`null`: gelöscht). Weicht er ab, hat jemand seitdem geändert → bleibt. */
  after: string | null;
}

export type GoalReview =
  | { state: "waiting" | "manual" }
  | { state: "pending" | "started"; key: string }
  | { state: "complete"; key: string; text: string };

export interface TaskData {
  /** Explicit choice in Based, independent of the GitHub assignee and later imports. */
  personalIssue?: boolean;
  v: 1;
  state: TaskState;
  input: string;
  /** Woher: Eingabefeld, Zeitplan, Watch … */
  source?: string;
  createdAt: number;
  updatedAt: number;
  /** Planversuche in diesem Durchgang (ungültige Ausgabe zählt). */
  attempts: number;
  plan?: ValidPlan;
  /** Entscheidung je Aktion (Sicherheitsstufe). */
  decisions?: Record<string, Decision>;
  /** Neue Record-IDs je Aktion, vor dem Ausführen vergeben (Idempotenz: existiert die ID, lief die Aktion schon). */
  targets?: Record<string, string>;
  question?: { actionID?: string; text: string; options: string[]; resultKey?: string };
  /** Antworten auf Rückfragen (für den nächsten Planversuch). */
  answers?: string[];
  /** Warum ein Vorschlag (über Budget, Regel, Modus). */
  proposal?: string[];
  /** Warum der Auftrag in „received“ wartet (offline, kein Modell). */
  waiting?: string;
  /** Nächster Planversuch nach Überlast oder Kontingent, auch nach einem Neustart. */
  planRetry?: { until: number; tries: number };
  /** Vorschlag bestätigt: auch „propose“-Aktionen laufen. */
  confirmed?: boolean;
  /** Ausgeführte Aktionen. */
  applied?: string[];
  /** Konkrete Teilaufträge dieses Durchgangs, einschließlich aller Schritte gestarteter Pläne. */
  delegatedRunIDs?: string[];
  /** Nur die ausdrücklich bestätigte Fassung. Frühere Abschlüsse ohne Kennung bleiben gültig. */
  acceptedResult?: { resultKey: string; runStamps?: Stamp[] };
  /** Ein Prüfversuch je Delegation. Kein Modellaufruf ohne diesen Marker. */
  goalReview?: GoalReview;
  /** Nur beim Anlegen oder einem ausdrücklichen Neuversuch gesetzt. Dieser Auftrag gehört dem Server. */
  serverRequest?: string;
  /** Der Webhook speichert nur Metadaten. Die erste Planung erfordert eine Antwort. */
  githubIssue?: {
    repo: string; number: number; title: string; state: "open" | "closed";
    updatedAt: number; receivedAt: number; closedByGitHub?: boolean;
    /** Distinguishes multiple deliveries within GitHub's one-second timestamp precision. */
    sequence?: number;
    deliveries?: string[];
    /** Only an explicit task completion, never the completion of a planning run. */
    closeRequestedFor?: number;
    /** Assignment to the verified account on the workspace connection at last sync. */
    assignedToAccount?: boolean;
    /** GitHub login of who wrote it (additive). Missing on issues from before. */
    author?: string;
    /** Label names on GitHub (22. 12. 2026, additive). Untrusted text; at most 20. */
    labels?: string[];
    /** Pull requests that reference this issue, newest first, at most 10 (additive). */
    pulls?: GithubPull[];
  };
  undo?: UndoEntry[];
  /** Antworttext (Aktion answer). */
  answer?: string;
  /** Eine Zeile Ergebnis für die Karte. */
  result?: string;
  error?: string;
  /** Notiz im Eingang (Fallback). */
  noteID?: string;
  projectID?: string;
  /** Run des Hauptagenten für diesen Auftrag (BSD-160). */
  runID?: string;
  /** Wer gerade daran arbeitet (Tab/Gerät) und bis wann (Swift-Sekunden). */
  lease?: { owner: string; until: number };
  usage?: { inputTokens: number; outputTokens: number; costUSD: number };
  log: TaskLogEntry[];
  [key: string]: unknown;
}

export const taskData = z.looseObject({
  v: z.literal(1),
  state: z.enum(TASK_STATES),
  input: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  attempts: z.number().default(0),
  log: z.array(z.looseObject({ at: z.number(), text: z.string() })).default([]),
  plan: jsonValue.optional(),
  delegatedRunIDs: z.array(z.string()).optional(),
  acceptedResult: z.looseObject({ resultKey: z.string(), runStamps: z.array(schema.stamp).optional() }).optional(),
});

/** Gespeicherten Auftrag lesen; Unbrauchbares → `undefined` (unbekannter Zustand einer neueren Version bleibt im Store). */
export function readTask(raw: unknown): TaskData | undefined {
  const r = taskData.safeParse(raw);
  return r.success ? (r.data as unknown as TaskData) : undefined;
}

/**
 * Was als Titel einer Anfrage gezeigt wird. Bei einem GitHub-Issue ist `input` die Anweisung an das Planungsmodell
 * (samt JSON); lesbar ist „repo #12 · Titel“. Sonst das, was eingegeben wurde.
 */
/** Zustand eines Pull Requests wie auf GitHub: Entwurf, offen, gemergt oder ohne Merge geschlossen. Offen für mehr. */
export type GithubPullState = "open" | "draft" | "merged" | "closed";
/** Alle Checks des letzten Commits zusammengefasst. Fehlt, solange es keine Checks gibt oder sie unbekannt sind. */
export type GithubChecks = "passing" | "failing" | "running";
export interface GithubPull {
  number: number;
  /** Untrusted text from GitHub. */
  title: string;
  state: GithubPullState;
  checks?: GithubChecks;
  /** Unix milliseconds. */
  updatedAt: number;
}

export function requestTitle(d: Pick<TaskData, "input" | "githubIssue">): string {
  return d.githubIssue ? `${d.githubIssue.repo} #${d.githubIssue.number} · ${d.githubIssue.title}` : d.input;
}

export function newTask(input: string, at: number, source?: string): TaskData {
  const t: TaskData = { v: 1, state: "received", input, createdAt: at, updatedAt: at, attempts: 0, log: [{ at, text: "Received" }] };
  if (source) t.source = source;
  return t;
}

/** Wie oft das Modell einen ungültigen Plan liefern darf, bevor der Auftrag als Notiz abgelegt wird (1 Retry). */
export const MAX_PLAN_ATTEMPTS = 2;
const LOG_LIMIT = 50;

export type TaskEvent = (
  /** Planen beginnt. */
  | { type: "understand" }
  /** Keine Verbindung / kein Modell: zurück auf „received“, wartet. */
  | { type: "wait"; reason: string; planRetry?: TaskData["planRetry"] }
  /** Gültiger Plan mit Entscheidungen; `next` sagt, wohin (Rückfrage, Vorschlag, Ausführen). */
  | { type: "planned"; plan: ValidPlan; decisions: Record<string, Decision>; next: "question" | "proposal" | "executing"; question?: TaskData["question"]; proposal?: string[] }
  /** Ungültige Modellausgabe: noch ein Versuch, oder (nach MAX_PLAN_ATTEMPTS) Fallback. */
  | { type: "planInvalid"; error: string }
  /** Fallback ausgeführt: als Notiz abgelegt. */
  | { type: "filed"; noteID: string; reason: string }
  /** Antwort auf die Rückfrage → neu planen. */
  | { type: "answer"; option: string; questionAt?: number; projectID?: string; resultKey?: string }
  /** Vorschlag bestätigt → ausführen. */
  | { type: "confirm" }
  /** Vorschlag/Rückfrage abgelehnt → als Notiz ablegen (nichts geht verloren). */
  | { type: "dismiss"; noteID: string }
  /** „Stop“ am Lauf: nichts wird mehr ausgeführt, die Eingabe bleibt als Notiz. */
  | { type: "stop"; noteID: string }
  /** „Keep project“: das Löschen abgelehnt. Es bleibt alles, wie es ist, auch keine Notiz. */
  | { type: "decline"; result: string }
  /** Ausgeführt (Ergebnis, Undo-Daten). */
  | { type: "executed"; applied: string[]; undo: UndoEntry[]; result: string; answer?: string; projectID?: string; delegatedRunIDs?: string[] }
  /** Eine Rückgabe oder ein wieder eingereihter Schritt ändert die Beurteilung des Auftrags. */
  | { type: "returned"; result: string; question?: TaskData["question"]; goalReview?: GoalReview;
      /** Nur für den Store. Der Runner bekommt die Eingabe ausschließlich beim erfolgreichen Start. */
      reviewAction?: { phase: "start" | "finish"; owner: string; key: string; text?: string } }
  | { type: "fail"; error: string }
  | { type: "undo"; result: string }
  /** „Try again“ nach Fehler oder Fallback. */
  | { type: "retry" }
) & {
  /** Nur für den Store. Eine verspätete Antwort gilt für genau diesen Planungsschritt. */
  expectedTask?: { owner: string; state: TaskState; updatedAt: number; runID?: string };
};

export class TransitionError extends Error {
  constructor(from: TaskState, event: TaskEvent["type"]) {
    super(`Task cannot go from “${from}” with “${event}”.`);
    this.name = "TransitionError";
  }
}

/** Erlaubte Übergänge: Ereignis → Zustände, aus denen es kommen darf. */
const ALLOWED: Record<TaskEvent["type"], readonly TaskState[]> = {
  understand: ["received", "understanding"],
  wait: ["understanding", "received"],
  planned: ["understanding", "question"],
  planInvalid: ["understanding"],
  filed: ["understanding", "received"],
  answer: ["question"],
  confirm: ["proposal"],
  dismiss: ["question", "proposal"],
  stop: ["received", "understanding", "question", "proposal", "executing", "delegated"],
  decline: ["proposal"],
  executed: ["executing"],
  returned: ["delegated", "question"],
  fail: ["received", "understanding", "executing", "question", "proposal"],
  undo: ["done"],
  retry: ["failed", "filed", "undone"],
};

export function canTransition(from: TaskState, event: TaskEvent["type"]): boolean {
  return ALLOWED[event].includes(from);
}

function log(t: TaskData, at: number, text: string) {
  t.log = [...t.log, { at, text }].slice(-LOG_LIMIT);
}

/** Der nächste Stand eines Auftrags. Rein: `task` bleibt unverändert. */
export function transition(task: TaskData, event: TaskEvent, at: number): TaskData {
  if (!canTransition(task.state, event.type)) throw new TransitionError(task.state, event.type);
  const t: TaskData = structuredClone(task);
  t.updatedAt = at;
  switch (event.type) {
    case "understand":
      t.state = "understanding";
      delete t.waiting;
      if (task.state === "received") log(t, at, "Understanding");
      break;
    case "wait":
      t.state = "received";
      t.waiting = event.reason;
      if (event.planRetry) t.planRetry = event.planRetry;
      delete t.lease;
      if (task.waiting !== event.reason) log(t, at, "Waiting: " + event.reason);
      break;
    case "planned":
      delete t.planRetry;
      delete t.waiting;
      t.plan = event.plan;
      t.decisions = event.decisions;
      t.state = event.next;
      delete t.error;
      if (event.question) t.question = event.question;
      else delete t.question;
      if (event.proposal) t.proposal = event.proposal;
      else delete t.proposal;
      log(t, at, event.next === "question" ? "Asked back" : event.next === "proposal" ? "Proposal" : "Planned");
      break;
    case "planInvalid":
      t.attempts += 1;
      t.error = event.error;
      log(t, at, `Plan invalid (${t.attempts}/${MAX_PLAN_ATTEMPTS}): ${event.error}`);
      // bleibt in „understanding“: der Runner versucht es noch einmal oder legt ab
      break;
    case "filed":
      t.state = "filed";
      t.noteID = event.noteID;
      t.result = "Filed as a note in Inbox";
      log(t, at, "Filed as a note: " + event.reason);
      break;
    case "answer":
      if ((event.questionAt !== undefined && task.updatedAt !== event.questionAt)
        || (event.resultKey !== undefined && !t.delegatedRunIDs?.length)) throw new Error("This question changed. Review it again.");
      if (event.projectID !== undefined) {
        if (!event.projectID || event.questionAt === undefined || t.projectID || t.githubIssue || t.delegatedRunIDs?.length
          || !t.plan?.actions.some(a => a.type === "ask" && a.id === t.question?.actionID)) throw new TransitionError(task.state, event.type);
        t.projectID = event.projectID;
      }
      // Eine Ergebnisprüfung darf niemals den ursprünglichen Plan erneut ausführen.
      if (t.delegatedRunIDs?.length) {
        if (event.option !== ACCEPT_RESULT || !t.question?.options.includes(ACCEPT_RESULT)) throw new TransitionError(task.state, event.type);
        if (!event.resultKey || event.resultKey !== t.question.resultKey || event.questionAt === undefined) {
          throw new Error("The result changed. Review the updated request.");
        }
        t.state = "done";
        t.acceptedResult = { resultKey: event.resultKey };
        delete t.question;
        log(t, at, "Result accepted");
        break;
      }
      if (t.question && event.questionAt !== undefined) log(t, at, t.question.text);
      t.answers = [...(t.answers ?? []), event.option];
      t.state = "understanding";
      t.attempts = 0;
      delete t.question;
      delete t.plan;
      delete t.decisions;
      log(t, at, `Answered: ${event.option}`);
      break;
    case "confirm":
      t.state = "executing";
      t.confirmed = true;
      log(t, at, "Confirmed");
      break;
    case "dismiss":
      t.state = "filed";
      t.noteID = event.noteID;
      t.result = "Filed as a note in Inbox";
      delete t.question;
      log(t, at, "Dismissed, filed as a note");
      break;
    case "stop":
      delete t.planRetry;
      t.state = "filed";
      t.noteID = event.noteID;
      t.result = "Stopped. Your request is a note in Inbox";
      delete t.question;
      delete t.proposal;
      delete t.waiting;
      delete t.lease;
      delete t.goalReview;
      log(t, at, "Stopped, filed as a note");
      break;
    case "decline":
      t.state = "done";
      t.applied = [];
      t.result = event.result;
      delete t.proposal;
      log(t, at, event.result);
      break;
    case "executed":
      t.state = event.delegatedRunIDs?.length ? "delegated" : "done";
      if (event.delegatedRunIDs?.length) t.delegatedRunIDs = event.delegatedRunIDs;
      t.applied = event.applied;
      t.undo = event.undo;
      t.result = event.result;
      if (event.answer !== undefined) t.answer = event.answer;
      if (event.projectID) t.projectID = event.projectID;
      delete t.error;
      delete t.lease;
      log(t, at, (t.state === "delegated" ? "Delegated: " : "Done: ") + event.result);
      break;
    case "returned":
      if (event.goalReview) t.goalReview = event.goalReview;
      t.state = event.question ? "question" : "delegated";
      t.result = event.result;
      if (event.question) t.question = event.question;
      else delete t.question;
      log(t, at, event.result);
      break;
    case "fail":
      t.state = "failed";
      t.error = event.error;
      delete t.lease;
      log(t, at, "Failed: " + event.error);
      break;
    case "undo":
      t.state = "undone";
      delete t.acceptedResult;
      t.result = event.result;
      delete t.undo;
      log(t, at, event.result);
      break;
    case "retry":
      delete t.planRetry;
      t.state = "received";
      t.attempts = 0;
      delete t.error;
      delete t.plan;
      delete t.decisions;
      delete t.targets;
      delete t.applied;
      delete t.delegatedRunIDs;
      delete t.goalReview;
      delete t.result;
      delete t.answer;
      delete t.undo;
      delete t.lease;
      delete t.confirmed;
      log(t, at, "Try again");
      break;
  }
  return t;
}

export const ACCEPT_RESULT = "Mark complete";

export interface ResultAcceptance { questionAt: number; resultKey: string }

/** Beim Anzeigen festhalten. Beim Antworten könnte schon eine neue Frage vorliegen. */
export function resultAcceptance(task: TaskData): ResultAcceptance | undefined {
  const resultKey = task.question?.resultKey;
  return task.delegatedRunIDs?.length && resultKey ? { questionAt: task.updatedAt, resultKey } : undefined;
}

/** Kurzer Titel aus der Eingabe (für den Record-Text). */
export function taskTitle(input: string): string {
  const line = input.trim().split("\n")[0]?.trim() ?? "";
  return line.length > 80 ? line.slice(0, 79).trimEnd() + "…" : line;
}
