// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Blatt mit Feldern in der iPhone-App. Ein Bereich beschreibt Abschnitte und Felder, gezeichnet werden sie überall
// gleich mit den Elementen von iOS (apps/mobile/ios/App/Screens/FormSheet.swift). Werte, Prüfung und Speichern bleiben
// in dem Bauteil, das im Browser dasselbe Formular zeichnet.
import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { askUser } from "../shell/prompts.js";
import { formScope, keptFields, useFormKeeper } from "./formDraft.js";
import { linkFrom, tidyLines, type MailLine } from "./mailText.js";
import type { PanelItem, PanelSection } from "./nativeMirror.js";
import { nativeScreens, useNativePart, type NativeChoice, type NativeRow } from "./nativeScreens.js";

interface Base { id: string; label: string; symbol?: string; detail?: string; disabled?: true }
export type NativeItem = Base & (
  | { kind: "text"; value: string; placeholder?: string; keys?: "url" | "number" | "email" | "secret" | /** Formel oder Code: nichts wird verbessert. */ "code"; /** Mehrere Zeilen. */ long?: true; /** Bei `secret`: Im Web steht schon etwas, das nicht mitkommt. */ filled?: true; /** Bekommt beim Öffnen die Tastatur. */ focus?: true; /** Der Name steht über dem Feld, weil der Platzhalter etwas anderes sagt. */ named?: true;
      /** Was iOS aus dem Schlüsselbund anbieten darf. */ fills?: "username" | "password" | "name"; /** Was mit dem Wert nicht stimmt, in Rot darunter. */ problem?: string;
      /** Mit Mikrofon am Feld: Diktat wie im Gespräch. Der Server dafür meldet sich über `dictate`. */ dictate?: true }
  /** Text mit Formatierung (MailField.swift); meldet `lines`. `rev` wechselt nur, wenn das Web die Zeilen selbst ändert. */
  | { kind: "rich"; lines: MailLine[]; rev: number; placeholder?: string }
  /** HTML zum Ansehen, ohne Skripte. Die Hülle holt es über `document`, sobald `rev` wechselt. */
  | { kind: "frame"; rev: number }
  | { kind: "toggle"; on: boolean; /** Was sich außerdem mit der Zeile tun lässt, im Menü an ihrem Ende. */ row?: NativeRow }
  /** Menü mit wenigen Antworten; `segments` zeigt sie nebeneinander. */
  | { kind: "pick" | "segments"; value: string; choices: NativeChoice[] }
  /** Viele Antworten: Das Blatt sucht darin und holt sie über `find`. */
  | { kind: "find"; value: string }
  /** Mehrere kurze Antworten nebeneinander, jede an oder aus. */
  | { kind: "chips"; choices: NativeChoice[] }
  /** Empfänger: jede Adresse eine Marke. `set` meldet eine dazu (an) oder weg (aus); zurück kommt `true`, sonst bleibt der Text stehen (`false`: Das ist keine Adresse). */
  | { kind: "people"; people: NativeChoice[] }
  /** Tag („2026-12-25“), mit `time` auch die Uhrzeit („14:30“). `none`: Der Tag darf fehlen, so heißt das dann. */
  | { kind: "date"; value: string; time?: string; min?: string; none?: string }
  /** Nur die Uhrzeit („09:00“). */ | { kind: "time"; value: string; /** Darf fehlen. */ none?: string }
  /** Nur zu lesen; `link`: Ein Tipp meldet sich mit `press`. */
  | { kind: "info"; value?: string; link?: true; /** Der Tipp führt auf eine weitere Seite des Blatts: Name und Wert stehen da, am Ende der Pfeil. */ more?: true }
  | { kind: "button"; role?: "primary" | "danger"; /** Die geltende Wahl trägt ein Häkchen. */ on?: true; /** Führt woandershin: Angefangenes (`dirty`) geht erst nach der Rückfrage. */ leaves?: true;
      /** Nimmt den Text des Blatts mit: Die Hülle sperrt ihn, solange noch ein Diktat oder eine Datei dafür unterwegs ist. Ältere Hüllen kennen es nicht. */ waits?: true }
  /** Foto, Kamera oder Datei wählen; sie kommt in Stücken über `take`. `scan`: Papier lässt sich scannen, das PDF kommt unter dieser Kennung. */
  | { kind: "attach"; scan?: string });
export interface NativeForm {
  /** Wechselt es, ist es ein anderes Formular: Angefangenes in den Feldern gilt dann nicht mehr. */
  id: string; title: string;
  /** Wovon die Rede ist, groß über den Feldern. */
  lead?: { title: string; lines: string[]; tint?: string };
  sections: (Omit<PanelSection, "items"> & { items: (NativeItem | PanelItem)[] })[];
  /** Auswahl mit Suchfeld (nativeMirror.ts); meldet `search`, mit seiner Kennung. */ search?: { id?: string; placeholder: string; value: string }; tabs?: { id: string; choices: NativeChoice[]; free?: true };
  /** Knopf rechts oben; ohne ihn steht dort nichts. Links steht `close` (sonst „Cancel“ bzw. „Done“). */
  save?: { label: string; disabled?: true; /** Kommt mit `save` zurück: Gemeint ist der Knopf, der dastand. */ id?: string }; close?: string; /** Eine Seite tiefer: Links oben steht der Pfeil zurück, er meldet sich mit `press` und dieser Kennung. */ back?: string; busy?: true; error?: string;
  /** Beginnt auf halber Höhe. */ half?: true; /** Angefangenes: Wegwischen fragt erst nach. */ dirty?: true;
}
/** Was ein Knopf der Hülle noch aufträgt: in die Zwischenablage legen oder das Teilen-Blatt von iOS öffnen. */
export type NativeErrand = { copy: string } | { share: string } | void;
export interface NativeFormHandlers {
  /** Datum mit Uhrzeit: „2026-12-25 14:30“. Schalter: Wahrheitswert. Chips: Kennung und an oder aus. */
  set?: (id: string, value: string | boolean, on?: boolean) => unknown;
  press?: (id: string) => NativeErrand | Promise<NativeErrand>; /** Ein Tipp auf eine Zeile (`row` mit `tap`). */ tap?: (id: string) => void;
  find?: (id: string, words: string) => NativeChoice[] | Promise<NativeChoice[]>;
  /** Was in einem Feld `people` steht und noch keine Marke ist, Buchstabe für Buchstabe. „Save“ muss es kennen. */ typed?: (id: string, text: string) => void;
  /** Zeilen eines Felds mit Formatierung. */ lines?: (id: string, lines: MailLine[]) => void; /** Das HTML zu `frame`. */ document?: (id: string) => string | undefined;
  /** Die Hand hat ein Feld verlassen. */ leave?: (id: string) => void;
  /** Ein Stück einer Datei aus einem Feld `attach`; `say`: Das geht nicht, und warum. */
  take?: (id: string, name: string, type: string, size: number, at: number, data: string) => Promise<{ say?: string; done?: true }>;
  /** Diktat über den eigenen Server (nativeDictation.ts). Ohne Antwort erkennt das Gerät selbst. */ dictate?: (action: string, id: string) => unknown;
  save?: (id?: string) => unknown; close: () => void; /** `close` fragt bei Angefangenem selbst. */ asks?: true; /** Merkt sich Angefangenes selbst auf dem Gerät. */ keeps?: true; /** Was im Suchfeld (`search`) steht. */ search?: (words: string) => void;
}

export interface NativePick { /** Was gemeint ist (Seite, Ordner), wo zwei Antworten gleich heißen können. */ id?: string; label: string; detail?: string; symbol?: string; on?: true; danger?: boolean; run: () => void }
/** Jede Antwort mit einer Kennung, die ihr gehört und nicht ihrem Platz: Der verschiebt sich, bis der Tipp ankommt (Astra Pro P2-006). */
export function keyedPicks(sections: readonly { title?: string; choices: readonly NativePick[] }[]) {
  const used = new Set<string>();
  return sections.map((s) => ({ ...s, choices: s.choices.map((c) => {
    const own = [s.title ?? "", c.id ?? c.label].join("\n");
    let key = own;
    for (let n = 2; used.has(key); n++) key = own + "\n" + n;
    used.add(key);
    return { ...c, id: key };
  }) }));
}

/** Eine Auswahl als Blatt: Abschnitte aus Antworten, ein Tipp wählt und schließt. */
export function useNativePicks(ask: { id: string; title: string; sections: { title?: string; choices: NativePick[] }[] } | undefined, close: () => void) {
  const sections = keyedPicks(ask?.sections ?? []);
  useNativeForm(ask && { id: ask.id, title: ask.title, close: "Cancel", half: true, sections: sections.map((s, i) => ({ id: String(i), ...(s.title ? { title: s.title } : {}),
    items: s.choices.map(({ run: _, danger, ...c }) => ({ kind: "button" as const, ...c, ...(danger ? { role: "danger" as const } : {}) })) })) },
  // Gibt es die Antwort nicht mehr, bleibt das Blatt offen: Geschlossen sähe es aus, als sei sie genommen.
  { close, press: (id) => { const chosen = sections.flatMap((s) => s.choices).find((c) => c.id === id); if (chosen) { close(); chosen.run(); } } });
}

/** Nur was erst mit seinem Knopf gilt, ist ein Entwurf. Alles andere steht schon im Workspace. */
const waitsForButton = (form: NativeForm) => !!form.save || form.sections.some((s) => s.items.some((x) => x.kind === "button" && x.role === "primary"));

/** Zeigt das Blatt, solange `form` da ist. Ohne Hülle geschieht nichts. */
export function useNativeForm(form: NativeForm | undefined, on: NativeFormHandlers) {
  const now = useRef({ form, on }), asking = useRef(false);
  useLayoutEffect(() => { now.current = { form, on }; });
  const keeper = useFormKeeper(() => (!form || on.keeps || !waitsForButton(form) || !nativeScreens() ? []
    : keptFields(formScope(form.title, form.id), form.sections.flatMap((s) => s.items), (...v) => flushSync(() => on.set?.(...v)))));
  /** „Cancel“ und Wegwischen. Was geschrieben ist, geht erst nach einer Rückfrage (Astra F117). */
  const leave = async (go: () => unknown): Promise<unknown> => {
    const { form, on } = now.current;
    if (!form?.dirty || on.asks) return go();
    if (asking.current) return;
    asking.current = true;
    const yes = await askUser("Your unsaved edits will be lost.", { title: "Discard changes?", okLabel: "Discard", cancelLabel: "Keep editing" }).finally(() => { asking.current = false; });
    // Steht inzwischen ein anderes Blatt da, war es nicht gemeint.
    if (yes && now.current.form?.id === form.id) return go();
  };
  const press = async (id: string) => {
    const go = () => now.current.on.press?.(id), item = now.current.form?.sections.flatMap((s) => s.items).find((x) => x.id === id);
    return (await (item?.kind === "button" && item.leaves ? leave(go) : go())) ?? null;
  };
  useNativePart("form", form, {
    // Sofort übernommen: „Save“ kommt gleich danach und muss den Buchstaben davor schon kennen.
    set: (id: string, value: string | boolean, state?: boolean) => { let said: unknown; keeper.hand(id); flushSync(() => { said = on.set?.(id, value, state); }); return said ?? null; },
    press, tap: (id: string) => { on.tap?.(id); },
    find: async (id: string, words: string) => (await on.find?.(id, words)) ?? [],
    typed: (id: string, text: string) => { flushSync(() => on.typed?.(id, text)); },
    // `true`: angekommen. Ohne das behält die Hülle die Zeilen und schickt sie wieder.
    lines: (id: string, lines: unknown) => { if (!on.lines) return false; flushSync(() => on.lines?.(id, tidyLines(lines))); return true; }, link: (typed: string) => linkFrom(typed) ?? null, document: (id: string) => on.document?.(id) ?? null,
    take: async (id: string, name: string, type: string, size: number, at: number, data: string) => (await on.take?.(id, name, type, size, at, data)) ?? null,
    dictate: async (action: string, id: string) => (await on.dictate?.(action, id)) ?? null,
    leave: (id: string) => { on.leave?.(id); }, save: (id?: string) => { void on.save?.(id); }, close: () => { void leave(() => now.current.on.close()); }, search: (words: string) => { on.search?.(words); },
  });
}
