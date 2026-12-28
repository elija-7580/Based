// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Eingabefeld der iPhone-App, das Based etwas fragt („Ask Based“, Chat). Die Hülle hält, was man sieht („@Titel“);
// hier steht dieselbe Nachricht mit Links, samt Entwurf und Vorschlägen für „@“. Der Entwurf übersteht das Ende der App.
import { useMemo, useRef, useState } from "react";
import { OBJECT_ICON, useObjectHits } from "../components/ObjectPicker.js";
import { mentionTypes } from "../components/useComposeMention.js";
import { mentionAt } from "../phone/askCard.js";
import { deviceDraft } from "../shell/composerDraft.js";
import { editShownMentions, insertMention, readMentions, shownMentions } from "../shell/composeMention.js";
import { objectNoun } from "../shell/objectDirectory.js";
import type { StoreClient } from "../worker/client.js";
import { symbolLead, type nativeRows, type NativeRow } from "./nativeScreens.js";

export function useNativeDraft(client: StoreClient, key: string) {
  const draft = useMemo(() => deviceDraft(key), [key]);
  const [text, setText] = useState(draft.read);
  const [given, setGiven] = useState<{ text: string; rev: number; over?: string[] }>(() => ({ text: shownMentions(text), rev: 0 }));
  const [cursor, setCursor] = useState(0);
  const latest = useRef(text), shown = shownMentions(text), rev = useRef(0);
  /** Was im Feld der Hülle stehen kann, soweit man es hier weiß: das zuletzt Getippte und was seither hineingelegt wurde. */
  const there = useRef([shown]);
  const write = (next: string) => { latest.current = next; draft.write(next); setText(next); };
  /**
   * Schreibt ins Feld, statt nur zu merken, was dort steht. `over` geht mit: Steht in der Hülle inzwischen etwas anderes, hat jemand
   * weitergeschrieben, und das bleibt (AskSheet.swift, `merged`). Sonst nähme das Leeren nach dem Senden den Anfang der nächsten Nachricht mit.
   */
  const put = (next: string) => {
    const said = shownMentions(next), over = there.current;
    write(next);
    there.current = [...over, said].slice(-8);
    rev.current += 1;
    setGiven({ text: said, rev: rev.current, over });
    setCursor(said.length);
  };
  const typed = mentionAt(shown, cursor);
  // Eine fertige Erwähnung sucht nicht weiter. Es zählt die Stelle: Nach „@Ada“ ist „@Adam“ weiter hinten eine neue.
  const at = typed !== undefined && [...readMentions(text)].some((m) => shownMentions(text.slice(0, m.start)).length === typed) ? undefined : typed;
  const found = useObjectHits(client, at === undefined ? "" : shown.slice(at + 1, cursor), mentionTypes, [], 6);
  return {
    text, shown, given, latest, write, put,
    /** Der Tipp kam aus einem Feld, in dem noch steht, was hier schon ersetzt ist: ein zweites „Send“, bevor sich das Feld geleert hat. */
    stale: (from: number | undefined) => from !== undefined && from !== rev.current,
    /** Was die Hülle meldet: Text des Felds und wo die Hand steht. Zurück kommt die Nachricht mit Links. */
    type: (value: string, to?: number) => { there.current = [value]; const next = editShownMentions(latest.current, value, to).text; write(next); if (to !== undefined) setCursor(to); return next; },
    /** Vorschläge für „@“, sonst nichts. */
    mentions: (rows: ReturnType<typeof nativeRows>): NativeRow[] | undefined => at === undefined ? undefined
      : found.hits.map((h) => rows.row({ id: `${h.type}:${h.id}`, title: h.title, detail: h.type === "run" ? "Agent run" : objectNoun(h.type), lead: symbolLead(OBJECT_ICON[h.type] ?? "link") },
        () => { const next = insertMention(shown, [at, cursor], h); put(editShownMentions(text, next.text).text); })),
  };
}
