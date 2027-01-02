// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Checkliste für die ersten zwei Tage (Elijá 27.12.2026): einmal durch den Kern von Based an einer echten Aufgabe.
// Heute planen und vorbereiten lassen, morgen erledigen. Was erledigt ist, sagt die Aufgabe selbst und ihr Lauf, nicht
// der Klick in der Liste; so zählt es auch, wenn jemand sie im Bereich Tasks abhakt.
//
// An, außer der Build schaltet sie aus (BASED_FIRST_DAYS=off, vite.config.ts); ein Test schaltet sie mit
// `__basedFirstDays = false` ab, einschalten kann die Seite sie nicht. Der Merker entsteht nur am Ende des Einstiegs
// (Welcome.tsx, App.tsx). Wer Based schon länger benutzt oder im Einstieg an einen gefüllten Workspace koppelt, hat
// keinen und sieht die Liste nie (#624). Er liegt nur auf diesem Gerät (localStorage), nichts davon verlässt es: keine
// Workspace-Records, kein Zählen.
import { dayStart, type DueState } from "@based/brain/home";

import { workspaceKey } from "../shell/localWorkspace.js";

declare const __BASED_FIRST_DAYS__: boolean | undefined;

const KEY = workspaceKey("based.firstDays");
/** Danach verschwindet die Liste von selbst, auch unfertig. */
export const FIRST_DAYS_MAX = 14;
/** Eine später geplante oder verschobene Aufgabe hält sie länger, aber nie über so viele Tage ab Beginn hinaus. */
export const FIRST_DAYS_LIMIT = 28;

export function firstDaysOn(): boolean {
  const built = typeof __BASED_FIRST_DAYS__ !== "boolean" || __BASED_FIRST_DAYS__;
  return built && (globalThis as { __basedFirstDays?: unknown }).__basedFirstDays !== false;
}

const guideSteps = ["members", "contacts", "client", "connections", "deal", "project", "agents", "sidebar"] as const;
export type GuideStep = typeof guideSteps[number];

export interface FirstDaysMark {
  checked?: GuideStep[];
  /** Der Einstieg war fertig (ms seit 1970); alle Zeiten hier genauso. */
  startedAt: number;
  /**
   * Die geplante Aufgabe (Zeile in Tasks), wann sie geplant wurde und an welchem Kalendertag („2027-01-05“). Was „am
   * nächsten Tag“ heißt, hängt am Tag: aus dem Zeitpunkt gerechnet verschöbe ihn eine Reise in eine andere Zeitzone.
   */
  task?: { id: string; at: number; day?: string };
  /** Der Entwurf stand in der geplanten Aufgabe; eine neu geplante beginnt ohne. */
  preparedAt?: number;
  finishedAt?: number;
  hidden?: boolean;
  /** Nur die zusätzlichen Wegweiser auf diesem Gerät. Ohne Auswahl bleibt der persönliche Einstieg. */
  guide?: "freelance" | "team";
}

export type FirstDaysStep = "setup" | "plan" | "prepare" | "finish";
export interface FirstDaysView {
  steps: { id: FirstDaysStep; done: boolean }[];
  done: number;
  /** Beginn des Tages, ab dem der letzte Schritt gilt; fehlt, solange nichts geplant ist. */
  opensAt?: number;
  open: boolean;
  /** Ab dann verschwindet die Liste von selbst. */
  end: number;
  /** Warum wieder zu planen ist: die Aufgabe war schon am selben Tag fertig, oder es gibt sie nicht mehr. */
  again?: "early" | "gone";
}

/** Beginn des Kalendertags am Ort des Geräts, `add` Tage weiter. */
const startOf = (day: string, add: number): number => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, m! - 1, d! + add).getTime();
};
const localDay = (ms: number): string => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

interface FirstDaysInput {
  mark: FirstDaysMark;
  /** Stand der geplanten Aufgabe, `null` = gibt es nicht mehr, `undefined` = noch nicht gelesen. */
  task: DueState | null | undefined;
  /** Seit wann sie erledigt ist, falls die offene Liste es gesehen hat; sonst zählt ihre letzte Änderung. */
  doneAt?: number | undefined;
  /** Der Entwurf steht in der Aufgabe. */
  prepared: boolean;
  ai: boolean;
  now: number;
}

export function firstDaysView({ mark, task, doneAt, prepared, ai, now }: FirstDaysInput): FirstDaysView {
  // „Morgen“ zählt ab dem Planen: Wer die Aufgabe noch am selben Tag abhakt, hat keinen zweiten Tag.
  const day = mark.task && (mark.task.day ?? localDay(mark.task.at));
  const nextDay = day === undefined ? undefined : startOf(day, 1);
  const again = !mark.task ? undefined : task === null ? "gone" as const : task?.done && (doneAt ?? task.changedMs) < nextDay! ? "early" as const : undefined;
  const planned = !!mark.task && !again;
  const finished = planned && !!task?.done;
  const steps = [
    { id: "setup" as const, done: true },
    { id: "plan" as const, done: planned },
    ...(ai ? [{ id: "prepare" as const, done: planned && (prepared || !!mark.preparedAt) }] : []),
    { id: "finish" as const, done: finished },
  ];
  const opensAt = planned ? Math.max(nextDay!, task?.dueMs === undefined ? 0 : dayStart(task.dueMs)) : undefined;
  // Der Tag, an dem die Aufgabe dran ist, gehört noch ganz dazu, auch wenn sie erst am letzten Tag verschoben wurde.
  const end = Math.min(dayStart(mark.startedAt, FIRST_DAYS_LIMIT),
    Math.max(dayStart(mark.startedAt, FIRST_DAYS_MAX), day === undefined ? 0 : startOf(day, 2), opensAt === undefined ? 0 : dayStart(opensAt, 1)));
  return { steps, done: steps.filter((s) => s.done).length, open: opensAt !== undefined && now >= opensAt && !finished, end,
    ...(opensAt === undefined ? {} : { opensAt }), ...(again ? { again } : {}) };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
function parse(raw: string | null | undefined): FirstDaysMark | undefined {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<FirstDaysMark> | null;
    if (!v || !time(v.startedAt)) return undefined;
    const checked = guideSteps.filter(step => Array.isArray(v.checked) && v.checked.includes(step));
    return { startedAt: v.startedAt, ...(checked.length ? { checked } : {}), ...(v.guide === "freelance" || v.guide === "team" ? { guide: v.guide } : {}), ...(v.task && typeof v.task.id === "string" && time(v.task.at) ? { task: { id: v.task.id, at: v.task.at, ...(typeof v.task.day === "string" && DAY.test(v.task.day) ? { day: v.task.day } : {}) } } : {}),
      ...(time(v.preparedAt) ? { preparedAt: v.preparedAt } : {}), ...(time(v.finishedAt) ? { finishedAt: v.finishedAt } : {}), ...(v.hidden === true ? { hidden: true } : {}) };
  } catch {
    return undefined;
  }
}

const listeners = new Set<() => void>();
let cache: FirstDaysMark | undefined | null = null;
let listening = false;
const tell = () => listeners.forEach((f) => f());

export const firstDays = {
  get(): FirstDaysMark | undefined {
    if (cache === null) {
      try { cache = parse(globalThis.localStorage?.getItem(KEY)); } catch { cache = undefined; }
    }
    return cache;
  },
  subscribe(fn: () => void): () => void {
    if (!listening && typeof addEventListener === "function") {
      listening = true;
      addEventListener("storage", (e: StorageEvent) => { if (e.key === KEY || e.key === null) { cache = null; tell(); } });
    }
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Der Einstieg ist fertig: die Liste beginnt, der erste Schritt ist schon getan. Antwort: ob es sie gibt. */
  start(now = Date.now()): boolean {
    if (!firstDaysOn()) return false;
    if (!this.get()) this.set({ startedAt: now });
    return true;
  },
  /** Einzelne Angaben ändern; `undefined` nimmt eine weg. */
  update(patch: { [K in keyof FirstDaysMark]?: FirstDaysMark[K] | undefined }): void {
    const was = this.get();
    if (was) this.set(Object.fromEntries(Object.entries({ ...was, ...patch }).filter(([, v]) => v !== undefined)) as unknown as FirstDaysMark);
  },
  /** Was nach einer zurückgestellten Uhr in der Zukunft liegt, beginnt jetzt; sonst bliebe die Liste bis dahin und 14 Tage länger. */
  trim(now = Date.now()): void {
    const was = this.get();
    if (!was || Math.max(was.startedAt, was.task?.at ?? 0) <= now) return;
    this.update({ startedAt: Math.min(was.startedAt, now), ...(was.task && was.task.at > now ? { task: { id: was.task.id, at: now, day: localDay(now) } } : {}) });
  },
  check(step: GuideStep, done: boolean): void {
    const checked = new Set(this.get()?.checked);
    if (done) checked.add(step);
    else checked.delete(step);
    this.update({ checked: checked.size ? [...checked] : undefined });
  },
  set(v: FirstDaysMark | undefined): void {
    cache = v;
    try {
      if (v) globalThis.localStorage?.setItem(KEY, JSON.stringify(v));
      else globalThis.localStorage?.removeItem(KEY);
    } catch {
      // nur für diese Sitzung
    }
    tell();
  },
  /** nur für Tests: Zwischenspeicher verwerfen */
  _reset(): void { cache = null; seen = false; },
};

/**
 * Kann die Liste gerade auf den Bildschirm gehören? Ob eine geplante Aufgabe sie länger hält, sagt erst ihr Stand
 * (`FirstDaysView.end`); bis er gelesen ist, gilt die Obergrenze.
 */
export const firstDaysShown = (mark: FirstDaysMark | undefined, now: number): mark is FirstDaysMark =>
  !!mark && !mark.hidden && now < dayStart(mark.startedAt, mark.task ? FIRST_DAYS_LIMIT : FIRST_DAYS_MAX);

/** War sie in diesem Fenster schon unfertig zu sehen? Dann bleibt „All done“ stehen, bis jemand sie schließt. */
let seen = false;

/** Für die Startseite ohne KI (PageView.tsx): Nur dann lohnt es, die Liste zu laden. */
export const firstDaysDue = (): boolean => {
  const mark = firstDays.get();
  if (!firstDaysOn() || !firstDaysShown(mark, Date.now())) return false;
  if (!mark.finishedAt) seen = true;
  return seen;
};
