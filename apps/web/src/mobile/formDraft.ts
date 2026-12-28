// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangenes in Formularen der iPhone-App. iOS beendet eine App jederzeit; was jemand in ein Formular getippt hat, steht
// deshalb auch auf dem Gerät und kommt zurück, sobald dasselbe Formular wieder aufgeht (Astra F162). Gemerkt wird nur, was die
// Hand geändert hat, zusammen mit dem, was davor dort stand. Gespeichert, verworfen oder geschlossen: Dann ist es weg.
// Wie jeder andere Entwurf wird es nie synchronisiert und gilt nicht für Gäste (shell/composerDraft.ts).
import { useLayoutEffect, useRef, useState } from "react";
import { deviceDraft } from "../shell/composerDraft.js";
import type { PanelItem } from "./nativeMirror.js";
import type { NativeChoice } from "./nativeScreens.js";
import type { NativeQuestions } from "./nativeViews.js";

/** Ein Feld, wie es gerade steht. `value` ist immer Text, damit sich jede Art Feld gleich merken lässt. */
export interface KeptField {
  /** Das Formular, zu dem es gehört. */ scope: string;
  /** Sein Name darin, derselbe nach jedem Start. */ key: string;
  /** Die Kennung, mit der die Hülle es meldet. */ id: string;
  value: string;
  /** Der Vorschlag darin wechselt mit der Uhr (Beginn eines Termins) und sagt nicht, ob es noch dasselbe Ding ist. */ loose?: true;
  /** Schreibt hinein, auf demselben Weg wie die Hand. */ put(value: string): void;
  /** Das Element, das das Formular zeigt: Solange es dasteht, ist das Formular offen, auch hinter einer Rückfrage. */ at?: Element;
}
/** Je Feld: was davor dort stand und was die Hand daraus gemacht hat. */
type Kept = Record<string, [before: string, now: string]>;
interface Open { draft: ReturnType<typeof deviceDraft>; before: Record<string, string>; mine: Set<string>; waits: Kept; tried: Map<string, number>; said: string; at: Element | undefined }

const text = (kept: Kept) => (Object.keys(kept).length ? JSON.stringify(kept) : "");
function parsed(stored: string): Kept {
  try {
    const all: unknown = JSON.parse(stored || "{}");
    if (typeof all !== "object" || !all) return {};
    return Object.fromEntries(Object.entries(all).filter((x): x is [string, [string, string]] => Array.isArray(x[1]) && x[1].length === 2 && x[1].every((v) => typeof v === "string")));
  } catch { return {}; }
}
const stands = (at: Element | undefined) => !!at?.isConnected && at.getClientRects().length > 0;

/** `again` liest die Formulare neu und ruft `look`, nachdem ein Feld zurückkam. */
export function formKeeper(again: () => void) {
  const forms = new Map<string, Open>();
  let latest: readonly KeptField[] = [], step: ReturnType<typeof setTimeout> | undefined;
  /** Zugegangen, bevor etwas zurückkam oder geschrieben wurde: Dann wartet das Angefangene weiter. */
  const close = (scope: string, form: Open) => { forms.delete(scope); if (form.tried.size || form.mine.size) form.draft.write(""); };
  const opened = (f: KeptField, fields: readonly KeptField[]): Open => {
    const draft = deviceDraft("form:" + f.scope), said = draft.read();
    let waits = parsed(said);
    // Ein anderes Ding, oder jemand hat es inzwischen geändert: Darüber schreibt ein alter Entwurf nicht.
    if (fields.some((x) => x.scope === f.scope && !x.loose && waits[x.key] && x.value !== waits[x.key]![0] && x.value !== waits[x.key]![1])) waits = {};
    return { draft, before: {}, mine: new Set(), waits, tried: new Map(), said, at: f.at };
  };
  /** Trägt das nächste Feld ein, das noch auf seinen Text wartet. */
  const bring = (fields: readonly KeptField[]): (() => void) | undefined => {
    let next: (() => void) | undefined;
    for (const f of fields) {
      const form = forms.get(f.scope)!, waits = form.waits[f.key];
      if (!waits) continue;
      const [before, now] = waits, tried = form.tried.get(f.key) ?? 0;
      if (form.mine.has(f.key)) delete form.waits[f.key];
      else if (f.value === now) { form.before[f.key] = before; form.mine.add(f.key); delete form.waits[f.key]; }
      // Was sich nicht setzen lässt, wird nicht ewig versucht.
      else if (!f.loose && f.value !== before || tried > 1) delete form.waits[f.key];
      else next ??= () => { form.tried.set(f.key, tried + 1); f.put(now); };
    }
    return next;
  };
  return {
    look(fields: readonly KeptField[]) {
      latest = fields;
      for (const [scope, form] of [...forms]) if (!fields.some((f) => f.scope === scope) && !stands(form.at)) close(scope, form);
      for (const f of fields) {
        if (!forms.has(f.scope)) forms.set(f.scope, opened(f, fields));
        forms.get(f.scope)!.before[f.key] ??= f.value;
      }
      const next = bring(fields);
      // Eines nach dem andern: Das nächste Feld kann davon abhängen (erst „Repeat“, dann „Every“).
      if (next && step === undefined) step = setTimeout(() => { next(); step = setTimeout(() => { step = undefined; again(); }, 0); }, 0);
      for (const [scope, form] of forms) {
        const here = fields.filter((f) => f.scope === scope);
        if (!here.length) continue;
        const now: Kept = { ...form.waits };
        for (const f of here) if (form.mine.has(f.key) && f.value !== form.before[f.key]) now[f.key] = [form.before[f.key]!, f.value];
        const said = text(now);
        if (said !== form.said) { form.said = said; form.draft.write(said); }
      }
    },
    /** Die Hand ändert dieses Feld. Was Based selbst einträgt, ist kein Entwurf. */
    hand(id: string) { const f = latest.find((x) => x.id === id); if (f) forms.get(f.scope)?.mine.add(f.key); },
    /** Alles ist zu. Endet die App, kommt es nie dazu, und das Angefangene bleibt liegen. */
    end() { clearTimeout(step); step = undefined; latest = []; for (const [scope, form] of [...forms]) close(scope, form); },
  };
}

/** Im Bauteil: `read` sagt nach jedem Zeichnen, was dasteht. Verschwindet das Bauteil, ist das Formular zu. */
export function useFormKeeper(read: () => readonly KeptField[]) {
  const now = useRef(read);
  const [keeper] = useState(() => { const mine = formKeeper(() => mine.look(now.current())); return mine; });
  useLayoutEffect(() => { now.current = read; keeper.look(read()); });
  useLayoutEffect(() => () => keeper.end(), [keeper]);
  return keeper;
}

const NEW = /^(New|Create) /;
/** Wer etwas Neues anlegt, findet es von überall wieder; sonst gehört es zu dem Ding, das gerade offen ist. */
export const formScope = (title: string, id = "") => JSON.stringify([NEW.test(title) ? "" : location.hash, id, title]);

type Put = (id: string, value: string | boolean, on?: boolean) => unknown;
/** Was sich an einem Feld merken lässt. `named`: Die Kennungen gelten nur für diesen Start (abgelesene Dialoge), dann zählt der Name der Antwort. */
export function keptValue(item: PanelItem, set: Put, named = false): Pick<KeptField, "value" | "loose" | "put"> | undefined {
  if ("disabled" in item && item.disabled) return undefined;
  switch (item.kind) {
    case "text": return { value: item.value, put: (v) => { set(item.id, v); } };
    case "toggle": return { value: item.on ? "on" : "", put: (v) => { set(item.id, v === "on"); } };
    case "time": return { value: item.value, loose: true, put: (v) => { set(item.id, v); } };
    case "date": return { value: item.time ? item.value + " " + item.time : item.value, loose: true, put: (v) => { set(item.id, v); } };
    case "pick": case "segments": {
      if (!named) return { value: item.value, put: (v) => { if (item.choices.some((c) => c.id === v)) set(item.id, v); } };
      return { value: item.choices.find((c) => c.id === item.value)?.label ?? "", put: (v) => { const c = item.choices.find((x) => x.label === v); if (c) set(item.id, c.id); } };
    }
    case "chips": {
      const name = (c: NativeChoice) => (named ? c.label : c.id);
      return { value: JSON.stringify(item.choices.filter((c) => c.on).map(name)), put: (v) => { const want = JSON.parse(v) as string[]; for (const c of item.choices) if (!!c.on !== want.includes(name(c))) set(item.id, c.id, !c.on); } };
    }
    case "people": return { value: JSON.stringify(item.people.map((p) => p.id)), put: (v) => { for (const who of JSON.parse(v) as string[]) if (!item.people.some((p) => p.id === who)) set(item.id, who, true); } };
    default: return undefined;
  }
}

/**
 * Die Felder eines Formulars. Eines mit Geheimem merkt sich das Gerät nicht, auch nicht den Rest davon. Ein Tag gilt nur beim
 * Anlegen ohne den Blick auf das, was vorher dort stand.
 */
export function keptFields(scope: string, items: readonly PanelItem[], set: Put, named = false, at?: Element): KeptField[] {
  if (items.some((x) => x.kind === "text" && (x.keys === "secret" || x.fills === "password"))) return [];
  const seen = new Map<string, number>(), fresh = JSON.parse(scope)[0] === "";
  return items.flatMap((item): KeptField[] => {
    const kept = keptValue(item, set, named);
    if (!kept) return [];
    // Derselbe Name kann in einem Formular zweimal stehen („Label“ jeder Zeile).
    const own = named ? item.kind + " " + item.label : item.id, n = seen.get(own) ?? 0;
    seen.set(own, n + 1);
    const { loose, ...rest } = kept;
    return [{ ...rest, ...(loose && fresh ? { loose } : {}), scope, id: item.id, key: n ? `${own}#${n}` : own, ...(at ? { at } : {}) }];
  });
}

type Question = NativeQuestions["questions"][number];
/** Die Antworten im Formular einer Datenbank. Sie gehen erst mit „Submit“ in den Workspace. */
export function keptAnswers(scope: string, questions: readonly Question[], set: Put): KeptField[] {
  return questions.flatMap((q): KeptField[] => {
    if (!q.options) return keptFields(scope, q.items, set);
    const { choices, many } = q.options, on = choices.filter((c) => c.on).map((c) => c.id);
    const put = (v: string) => {
      const want = JSON.parse(v) as string[];
      if (many) { for (const c of choices) if (c.on !== want.includes(c.id)) set(q.id, c.id, !c.on); } else set(q.id, choices.some((c) => c.id === want[0]) ? want[0]! : "");
    };
    return [{ scope, key: q.id, id: q.id, value: JSON.stringify(on), put }];
  });
}
