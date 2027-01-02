// BSD-160 / ADR 0007: Runs, Projekte, Agenten und Zeitpläne als Records im Store (Sync v2 überträgt sie wie jeden
// Block; ADR 0002: unbekannte Felder bleiben erhalten). Gleiches Muster wie Chats (transcript.ts):
//   { type: <Typ>, parent: "w", text: <Name/Titel>, props: { <feld>: Daten } }
// Zeiten in Swift-Sekunden (seit 2001), wie alle Zeiten im Store.
import type { TextOrigins } from "./brief.js";
import { keyOf, makeBlock, plainText, sortKeys, type Block, type JSONValue, type Tx, type WorkspaceStore } from "@based/core";
import type { PermissionMode } from "../engine.js";
import type { RunKind, RunStatus } from "./basics.js";

export const DEVICE_TYPE = "agentDevice";

export interface ProjectDevices {
  devices: string[];
  tool?: string;
}

export interface AgentDeviceData {
  /** Per-request facts only. Never publish paths, executable lists or account details. */
  checks?: Array<{ requestID: string; projectID: string; checkedAt: number; projectAllowed: boolean; folderReady: boolean; toolsReady: boolean; freeSlots: number }>;
  v: 1;
  deviceID: string;
  /** UTC Unix milliseconds. Presence is informational, never an authorization. */
  seenAt: number;
}

export function isAgentDeviceID(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
}

export function onAgentDevice(data: { deviceID?: string; placement?: unknown }, deviceID?: string, pinnedOnly = false): boolean {
  return data.deviceID === undefined ? !data.placement && !pinnedOnly : isAgentDeviceID(deviceID) && deviceID === data.deviceID;
}

export const RUN_TYPE = "agentRun";
export const PROJECT_TYPE = "agentProject";
export const AGENT_TYPE = "agentProfile";
export const SCHEDULE_TYPE = "agentSchedule";
/** Squad (Elija 11.12.2026): eine Gruppe aus Agenten mit einer Leitung, der man Aufgaben gibt. Neue Record-Art. */
export const SQUAD_TYPE = "agentSquad";

export { fromMs, INBOX_PAGE_ID, isRunFinished, MAIN_AGENT_ID, SWIFT_EPOCH_MS, toMs } from "./basics.js";
export type { RunKind, RunStatus } from "./basics.js";

export interface Usage3 {
  inputTokens: number;
  outputTokens: number;
  costUSD: number;
}

export const isServerOwner = (owner: string) => owner === "server" || owner.startsWith("server:");

export interface RunData {
  /** Snapshot at dispatch. Never turn a waiting group into an ordinary unpinned job. */
  placement?: ProjectDevices & { reason: string; waiting?: string };
  /** Input bytes stay with the executing process. Never retry this turn as text alone. */
  pictureCount?: number;
  /** Stable execution target. Independent of the transient lease owner. */
  deviceID?: string;
  v: 1;
  kind: RunKind;
  status: RunStatus;
  agentID: string;
  title: string;
  startedAt: number;
  endedAt?: number;
  parentID?: string;
  taskID?: string;
  projectID?: string;
  /** null = no folder at dispatch, absent = legacy run. Never grants access to the folder. */
  projectFolderAtDispatch?: string | null;
  chatID?: string;
  scheduleID?: string;
  /** Auftrag an einen Unteragenten / geplanten Lauf. */
  instructions?: string;
  model?: string;
  /** Owner's subscription on its original server. Absent for the default login. */
  account?: string;
  /** Stable provider/model selection, independent of the engine's display label. */
  modelRef?: string;
  /** Distinguishes an explicit retry from an offline replay of the initial queue entry. */
  retryCount?: number;
  /** Von selbst wiederholt nach einem vorübergehenden Fehler (recovery.ts): Zahl der Versuche und frühester nächster Beginn. */
  autoRetries?: number;
  retryAt?: number;
  /** Queue changes never create a new attempt or replace the assigned device, model or approval. */
  paused?: boolean;
  priority?: "low" | "normal" | "high";
  queueRevision?: number;
  /** Persisted before dispatch. An interrupted write is as unsafe to repeat as a confirmed one. */
  writeAttempt?: string;
  /** ID eines begonnenen externen Aufrufs, bis eine erfolgreiche Antwort vorliegt. */
  pendingEffect?: string;
  writeTracking?: boolean;
  declinedApprovalID?: string;
  durationMs?: number;
  usage: Usage3;
  /** Kosten in € (aus `usage.costUSD` mit dem Kurs zum Zeitpunkt des Schreibens). */
  costEUR: number;
  /** Kosten nach Kalendermonat (YYYY-MM), für Läufe, die über einen Monatswechsel hinweg fortsetzen. */
  costByMonthEUR?: Record<string, number>;
  /** Offene Reservierung für eine Modellanfrage, mit Ablauf in Swift-Sekunden. */
  budgetHold?: { eur: number; until: number };
  /** Obergrenze für diesen Lauf (€). */
  budgetEUR?: number;
  /** Anteil an einem Abo-Kontingent (0…1), wenn ein CLI-Abo lief – nur Feld, Based schätzt es nicht. */
  subscriptionShare?: number;
  result?: string;
  /** Squads (11.12.2026): Rolle und Anweisungen des Agenten bzw. der Leitung für diesen Lauf – zum Zeitpunkt der Zuweisung festgehalten. */
  system?: string;
  /** Aus welchen Records `instructions` und `system` stammen (brief.ts). Fehlt bei älteren Läufen. */
  textOrigins?: { instructions?: TextOrigins; system?: TextOrigins };
  /** Squad, in dessen Auftrag der Lauf arbeitet (Lauf der Leitung und die weitergegebenen Läufe). */
  squadID?: string;
  /** Created by delegate_task. A follow-up can share the parent and squad without belonging to that answer. */
  squadPart?: true;
  /** Direct handoffs of this lead. Their records may arrive in a later sync batch. */
  squadPartIDs?: string[];
  /** A clarification the lead could not settle. Never a tool grant. */
  squadQuestion?: { id: string; text: string; answer?: string };
  /** Aufgabe (Zeile eines Aufgaben-Trackers), für die der Lauf arbeitet (11.12.2026, agents/taskRows.ts). */
  taskRowID?: string;
  fromPersonField?: boolean;
  /** Personen-Wert, über den die Aufgabe vergeben wurde (`agent:<id>` oder `squad:<id>`). */
  assignee?: string;
  /** Authored blocks of a new delegation or the start of an explicit suffix on an existing task. */
  orderSource?: { blocks?: string[]; start?: number };
  /** Routinen (11.12.2026): warum der Lauf entstand – Uhr, „Run now“ oder Ereignis (`RunCause`, routines.ts). */
  trigger?: unknown;
  /** Vermerk des Schleifenschutzes (kein echter Lauf): die Routine lief in einer Stunde zu oft. */
  loopGuard?: boolean;
  lease?: { owner: string; until: number };
  /** BSD-168: Aufruf, auf dessen Freigabe der Lauf wartet („Needs you“) – übersteht Neuladen und gilt auf jedem Tab. */
  approval?: RunApproval;
  /** Rückfrage eines Werkzeugs (14.12.2026): was der Aufruf ändern würde, aus einem Probelauf beim Anlegen (optional). */
  preview?: string;
  /** BSD-168: Freigabe nach einem Neustart erteilt; der Lauf setzt mit seinem Transkript fort und darf genau diesen Aufruf. */
  resume?: RunApproval & { ok: boolean };
  /** Eben einzeln erlaubter Aufruf (22.12.2026): darf einmal auch außerhalb der Schreibziele schreiben. Nur während des Laufs. */
  grantedCall?: Pick<RunApproval, "name" | "arguments">;
  /**
   * 28.12.2026: Entscheidungen des Nutzers aus dem Gedächtnis, auf die sich der Lauf für ein Werkzeug beruft
   * (`RunDecision[]`, memory/decisions.ts). Nur der Host schreibt sie, nachdem er sie geprüft hat.
   */
  decisions?: unknown;
  /** Agenten-Graph (11.12.2026, graph.ts): Läufe, die vorher fertig sein müssen. Der Runner startet erst danach. */
  dependsOn?: string[];
  /** Welle im Plan (ab 1), nur zur Anzeige; ohne Feld wird sie aus `dependsOn` gerechnet. */
  wave?: number;
  /** Rolle im Graphen: orchestrator, advisor, implementer, reviewer, researcher (offene Aufzählung). */
  role?: string;
  /** Unabhängige Prüfung (02.01.2027, planReview.ts): Auftrag und Urteil eines Prüflaufs. Unlesbar sperrt wie fehlend. */
  review?: import("./planReview.js").RunReview;
  /** Ein Prüfschritt liest dieses Ergebnis: Es bleibt länger als eine Vorschau. */
  reviewed?: true;
  /** Nacharbeit nach einer Prüfung: Kriterien mit Grund und das Ergebnis davor. */
  rework?: import("./planReview.js").RunRework;
  /** Bitte um Nacharbeit oder erneute Prüfung, aus der dieser Versuch entstand, mit dem Stand, den der Mensch sah. */
  reopened?: import("./planReview.js").RunReopening;
  /** Aufgezeichnete Befehle eines geprüften Schritts (planReviewProof.ts). Schreibt nur der Runner. */
  receipts?: import("./planReviewProof.js").RunReceipts;
  /** Plan (`agentPlan`) und Knoten, aus dem der Lauf entstand. */
  planID?: string;
  planNodeID?: string;
  workflow?: import("./workflows.js").ProjectWorkflowRef;
  /**
   * Lauf eines Agenten außerhalb von Based (Claude Code, Codex …), der sich über MCP selbst eingetragen hat
   * (`create_run` mit `external: true`). Based führt ihn nie aus und meldet ihn ohne Lease nicht als unterbrochen;
   * Stand, Ergebnis und Kosten meldet der Agent mit `update_run`.
   */
  external?: boolean;
  /** Wie sich dieser Agent nennt („Claude Code“). Nur mit `external`; ohne Angabe steht dort der Hauptagent (28.12.2026). */
  externalAgent?: string;
  /**
   * Sitzung im Bereich Coding, die an der Aufgabe arbeitet (28.12.2026, codingRuns.ts): Kennung der Sitzung, ihr Ordner
   * und die Kennung des Servers, auf dem sie läuft. Nur mit `external`.
   */
  coding?: RunCoding;
  /**
   * Der Lauf hat Text gelesen, den andere geschrieben haben, oder wurde von so einem Lauf angelegt (foreignReads.ts).
   * Steht am Record, damit es Neustarts übersteht und an weitergegebene Läufe mitgeht.
   */
  foreign?: boolean;
  /** Woher eine Nachricht im Gespräch kam, wenn nicht aus der App (heute nur „mail“). */
  via?: string;
  projectComment?: { pageID: string; threadID: string; revision: string };
  captureIdea?: { receiptID: string; sourceID: string; pageID?: string };
  /** Das Gespräch, zu dem der Lauf gehört (28.12.2026, conversation.ts): eine Nachricht (`kind: chat`) oder ein Auftrag daneben. */
  conversation?: string;
  /** Der Hauptagent hat von selbst nachgesehen und nichts gefunden (checkIn.ts): steht nicht im Gespräch. */
  quiet?: boolean;
  /** Source coverage only. No account labels, message bodies or tool arguments. */
  briefing?: import("./briefing.js").BriefingReceipt;
  /** Eine Nachricht im Gespräch: Nach der Antwort merkt sich Based, was der Nutzer darin entschieden hat (28.12.2026, seine Einstellung am Gerät). */
  keepDecisions?: boolean;
  [key: string]: unknown;
}

/** `host`: Die Sitzung läuft in einem anderen Programm („herdr“, „t3“, „orca“; acp/hosts.ts), `session` ist ihre Kennung dort. */
export interface RunCoding { session: string; folder: string; place?: string; host?: string }

export interface RunApproval {
  callID: string;
  name: string;
  arguments: unknown;
  /** Auch bei wiederverwendeter Aufrufkennung nur diese Frage in diesem Versuch. */
  scope?: {
    id: string;
    runID: string;
    attempt: string;
    agentID: string;
    projectID?: string;
    chatID?: string;
    deviceID?: string;
    account?: string;
    effect: "read" | "write" | "external";
    expiresAt: number;
  };
  /** Einmalige Kennung im Journal des Servers. Die App antwortet, nur der Server setzt mit seinen Werkzeugen fort. */
  server?: string;
}

export type ProjectStatus = "active" | "paused" | "done";

export interface ProjectData {
  workflows?: import("./workflows.js").ProjectWorkflow[];
  v: 1;
  status: ProjectStatus;
  goal?: string;
  /** Neue Projektaufträge nach Ausführung einmal werkzeugfrei prüfen. Standard: manuell. */
  autoReview?: boolean;
  /** Neue Aufträge an den ausdrücklich eingerichteten Server binden. */
  backgroundTasks?: boolean;
  /** Projektseite (Updates des Hauptagenten landen dort). */
  pageID?: string;
  /** Berechtigungs-Schicht des Projekts (`mode …` + Regeln). */
  permissions?: string;
  budgetEUR?: number;
  createdAt: number;
  /** BSD-222: erlaubte MCP-Connections im Projekt (IDs); `undefined` = keine Einschränkung. */
  connections?: string[];
  /** Agenten-Graph, Kontext-Paket (11.12.2026): Seiten, die jeder Lauf im Projekt als Kontext bekommt (IDs, Reihenfolge zählt). */
  contextPages?: string[];
  /**
   * 12.12.2026 (domain/projects.ts, additiv): Optionen „Project“ in Aufgaben-Trackern, die ausdrücklich zu diesem
   * Projekt gehören. Nur durch Bestätigung eines Menschen gesetzt, nie über gleiche Namen.
   */
  trackerOptions?: { databaseID: string; optionID: string }[];
  /**
   * 22.12.2026 (domain/roadmap.ts, additiv): Meilensteine der Roadmap. `day` ist der Kalendertag „YYYY-MM-DD“ und
   * steht im Record (nicht aus der Zeitzone des Geräts gerechnet); `doneAt` in Unix-Millisekunden.
   */
  milestones?: { id: string; name: string; day: string; doneAt?: number }[];
  /** 28.12.2026: Ordner des Codes auf dem Rechner, auf dem die Coding-Agenten laufen (absoluter Pfad). Vorschlag für „Start coding“. */
  codeFolder?: string;
  deviceGroup?: ProjectDevices;
  /** No lead means the existing main-agent planner. IDs survive display name changes. */
  lead?: { agentID: string; squadID?: string };
  [key: string]: unknown;
}

export interface AgentData {
  v: 1;
  kind: "main" | "agent";
  writeScope?: import("./writeScope.js").AgentWriteScope;
  model?: string;
  /** Owner's subscription on its original server. Absent for the default login. */
  account?: string;
  /** € je Kalendermonat; `undefined` = unbegrenzt. */
  monthlyBudgetEUR?: number;
  /** BSD-392 (Swift `dailyTokenBudget`): Tokens je Kalendertag; ab 80 % Low, ab 100 % keine geplanten Läufe. `undefined` = unbegrenzt. */
  dailyTokenBudget?: number;
  /** Ein Unteragent bis zu dieser Schätzung läuft ohne Bestätigung (€). */
  perTaskEUR?: number;
  /** Kurs für API-Kosten (Anbieter melden USD). */
  eurPerUSD?: number;
  permissions: { mode: PermissionMode; rules: string };
  /** Eingebundenes Abo (Claude/ChatGPT über CLI): nur Angaben, keine Schätzung. */
  subscription?: { name: string; share?: number };
  /** BSD-222: erlaubte MCP-Connections (IDs); `undefined` = alle, die für Agenten freigegeben sind. */
  connections?: string[];
  /** Squads (11.12.2026), nur `kind: "agent"`: wofür der Agent da ist, in einer Zeile („Researcher“). */
  role?: string;
  /** Wie er arbeiten soll (geht als System-Text in jeden seiner Läufe). */
  instructions?: string;
  /** Skills je Agent (11.12.2026, Multica-Abgleich): Kennungen von Skills aus dem Agent Brain; ihr Text geht in jeden seiner Läufe. */
  skills?: string[];
  [key: string]: unknown;
}

export interface SquadData {
  v: 1;
  /** Agent, der Aufgaben annimmt und verteilt (`MAIN_AGENT_ID` oder ein eigener Agent). */
  leaderID: string;
  /** Weitere Mitglieder (Agenten-IDs), ohne die Leitung. */
  memberIDs: string[];
  /** Wie der Squad arbeitet (geht an die Leitung). */
  instructions?: string;
  createdAt: number;
  [key: string]: unknown;
}

export interface ScheduleData {
  workflow?: import("./workflows.js").ProjectWorkflowRef;
  /** Target of future runs only. */
  deviceID?: string;
  /** Ceiling for one run. Otherwise use the task budget of the workspace. */
  budgetEUR?: number;
  v: 1;
  when: string;
  prompt: string;
  agentID: string;
  enabled: boolean;
  projectID?: string;
  /** Nächster Termin (Swift-Sekunden); `undefined` = keiner mehr (einmalig, vorbei). */
  nextAt?: number;
  lastAt?: number;
  /** Auftrag, der den Zeitplan angelegt hat. */
  taskID?: string;
  /**
   * Routinen mit Auslösern (11.12.2026): startet bei einem Ereignis statt nach der Uhr (`RoutineTrigger`, routines.ts).
   * Dann ist `when` leer und es gibt kein `nextAt` – ältere Apps sehen einen Zeitplan ohne weiteren Termin.
   */
  trigger?: unknown;
  /** Ja/Nein-Bedingung in Worten; der Agent prüft sie zuerst und hört auf, wenn sie nicht gilt. */
  condition?: string;
  /**
   * 12.12.2026: IANA-Zeitzone, in der `when` gilt („daily 07:00“ in Europe/Berlin, auch wenn der Server in UTC
   * rechnet). Fehlt sie (ältere Routinen), gilt die Zeitzone des ausführenden Geräts wie bisher.
   */
  timeZone?: string;
  /**
   * 22.12.2026: Zielseite der Routine. Ihre Läufe dürfen an genau diese Seite ohne Rückfrage anhängen
   * (`append_markdown`), sonst gilt weiter: nur Schreibziele oder einzeln Erlaubtes. Nur der Mensch setzt sie
   * (Dialog der Routine), kein Werkzeug.
   */
  targetPageID?: string;
  /** 28.12.2026: `"main"`: Die Ergebnisse stehen im Gespräch mit dem Hauptagenten (conversation.ts). */
  conversation?: string;
  /** 28.12.2026: Der Hauptagent sieht von selbst nach (checkIn.ts): Stunden, in denen er das darf, und was zuletzt anstand. */
  checkIn?: import("./checkIn.js").CheckInData;
  [key: string]: unknown;
}

export interface Rec<T> {
  id: string;
  name: string;
  data: T;
  createdAt: number;
  updatedAt: number;
}

/** BSD-222: MCP-Connection (Konfiguration, ohne Geheimnis), siehe mcp/connections.ts. */
export const CONNECTION_TYPE = "mcpConnection";

// Eingang (11.12.2026, inbox/): Benachrichtigungen, Vorschläge („For you“) und deren Einstellungen.
// Pinned work uses a separate payload. A runner predating device routing must never see
// an apparently ordinary queued run, or create an unpinned run from the same routine.
function deviceField(type: string): string | undefined {
  return type === RUN_TYPE ? "deviceRun" : type === SCHEDULE_TYPE ? "deviceSchedule" : undefined;
}

function payloadKey(type: string, value: object) {
  const key = deviceField(type);
  // Older device-aware runners ignore an unassigned deviceRun (missing deviceID).
  if (type === RUN_TYPE && "placement" in value && value.placement && (!("deviceID" in value) || value.deviceID === undefined)) return key!;
  if (!key || !("deviceID" in value) || value.deviceID === undefined) return FIELD[type]!;
  if (!isAgentDeviceID(value.deviceID)) throw new Error("Choose a valid agent device ID.");
  return key;
}

const FIELD: Record<string, string> = { [DEVICE_TYPE]: "device", calendarEvent: "calendarEvent", [RUN_TYPE]: "run", [PROJECT_TYPE]: "project", [AGENT_TYPE]: "agent", [SCHEDULE_TYPE]: "schedule", [SQUAD_TYPE]: "squad", agentTask: "task", [CONNECTION_TYPE]: "connection", notification: "notification", suggestion: "suggestion", inboxPrefs: "prefs", taskComment: "comment", pageComment: "pageComment", agentPlan: "plan", agentPolicy: "policy", personNote: "note", peopleSource: "source", objectLink: "link" };

/** Daten aus einem Block lesen (Feld je Typ). */
export function dataOf<T>(b: Block | undefined, type: string): T | undefined {
  if (!b || b.type !== type || b.trashedAt !== undefined) return undefined;
  const props = b.props as Record<string, unknown> | undefined;
  const key = deviceField(type);
  const pinned = key !== undefined && props && Object.hasOwn(props, key);
  const v = props?.[pinned ? key : FIELD[type]!];
  const run = v as RunData | undefined;
  const waiting = key === "deviceRun" && run?.deviceID === undefined && Array.isArray(run?.placement?.devices);
  if (pinned && ((!waiting && !isAgentDeviceID(run?.deviceID)) || props[FIELD[type]!] !== undefined)) return undefined;
  return v !== null && typeof v === "object" && (v as { v?: unknown }).v === 1 ? (v as T) : undefined;
}

export const recOf = <T>(b: Block, data: T): Rec<T> => ({ id: b.id, name: plainText(b.text), data, createdAt: b.createdAt, updatedAt: b.updatedAt });

/** Alle Records eines Typs (unter „w“), neueste zuerst. */
export function listRecords<T>(store: WorkspaceStore, type: string): Rec<T>[] {
  const out: Rec<T>[] = [];
  for (const id of store.rootIDs(type)) {
    const b = store.blocks.get(id);
    const d = dataOf<T>(b, type);
    if (b && d) out.push(recOf(b, d));
  }
  return out.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
}

/** Same order as a single-type lookup. */
export function listRecordsOf(store: WorkspaceStore, types: readonly string[]): Record<string, Rec<unknown>[]> {
  return Object.fromEntries(types.map((type) => [type, listRecords(store, type)]));
}

export function getRecord<T>(store: WorkspaceStore, type: string, id: string): Rec<T> | undefined {
  const b = store.blocks.get(id);
  const d = dataOf<T>(b, type);
  return b && d ? recOf(b, d) : undefined;
}

/** Record in einer Transaktion anlegen. */
export function putRecord(store: WorkspaceStore, tx: Tx, type: string, id: string, name: string, data: object, /** Zeitpunkt des Anlegens (Swift-Sekunden), wenn er von außen kommt (GitHub-Kommentar); sonst jetzt. */ at?: number) {
  const [sk] = sortKeys(store, "w", { kind: "end" }, 1);
  tx.put({ kind: "block", data: makeBlock({ id, type, parent: "w", sk: sk!, ...(name ? { text: name } : {}), props: { [payloadKey(type, data)]: data as JSONValue } as Block["props"] & object, createdBy: store.userID }, at ?? store.now()) });
}

/** Daten eines Records in einer Transaktion ändern (bekannte und unbekannte Felder bleiben, `f` ändert die Kopie). */
export function updateRecord<T extends object>(tx: Tx, type: string, id: string, f: (d: T) => void, name?: string) {
  tx.update(id, (b) => {
    const props = { ...b.props } as Record<string, unknown>;
    const key = deviceField(type);
    const field = key && Object.hasOwn(props, key) ? key : FIELD[type]!;
    const cur = structuredClone(props[field] ?? {}) as T;
    f(cur);
    const next = payloadKey(type, cur);
    if (next !== field) delete props[field];
    b.props = { ...props, [next]: cur as unknown as JSONValue } as Block["props"] & object;
    if (name !== undefined) {
      if (name === "") delete b.text;
      else b.text = name;
    }
  });
}

export function removeRecord(tx: Tx, id: string) {
  tx.remove(keyOf("block", id));
}

export const defaultMainAgent = (): AgentData => ({ v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" }, perTaskEUR: 0.5, eurPerUSD: 0.92 });
