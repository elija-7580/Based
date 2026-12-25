// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Eingabefeld der iPhone-App, das Based etwas fragt („Ask Based“, Chat). Die Hülle hält, was man sieht („@Titel“);
// hier steht dieselbe Nachricht mit Links, samt Entwurf und Vorschlägen für „@“.
import { useMemo, useRef, useState } from "react";
import { OBJECT_ICON, useObjectHits } from "../components/ObjectPicker.js";
import { mentionTypes } from "../components/useComposeMention.js";
import { mentionAt } from "../phone/askCard.js";
import { composerDraft } from "../shell/composerDraft.js";
import { editShownMentions, insertMention, readMentions, shownMentions } from "../shell/composeMention.js";
import { objectNoun } from "../shell/objectDirectory.js";
import type { StoreClient } from "../worker/client.js";
import { symbolLead, type nativeRows, type NativeRow } from "./nativeScreens.js";

export function useNativeDraft(client: StoreClient, key: string) {
  const draft = useMemo(() => composerDraft(key), [key]);
  const [text, setText] = useState(draft.read);
  const [given, setGiven] = useState(() => ({ text: shownMentions(text), rev: 0 }));
  const [cursor, setCursor] = useState(0);
  const latest = useRef(text), shown = shownMentions(text);
  const write = (next: string) => { latest.current = next; draft.write(next); setText(next); };
  /** Schreibt ins Feld, statt nur zu merken, was dort steht. */
  const put = (next: string) => { write(next); setGiven((g) => ({ text: shownMentions(next), rev: g.rev + 1 })); setCursor(shownMentions(next).length); };
  const typed = mentionAt(shown, cursor);
  // Eine fertige Erwähnung sucht nicht weiter.
  const at = typed !== undefined && [...readMentions(text)].some((m) => shown.startsWith("@" + m.label, typed)) ? undefined : typed;
  const found = useObjectHits(client, at === undefined ? "" : shown.slice(at + 1, cursor), mentionTypes, [], 6);
  return {
    text, shown, given, latest, write, put,
    /** Was die Hülle meldet: Text des Felds und wo die Hand steht. Zurück kommt die Nachricht mit Links. */
    type: (value: string, to?: number) => { const next = editShownMentions(latest.current, value).text; write(next); if (to !== undefined) setCursor(to); return next; },
    /** Vorschläge für „@“, sonst nichts. */
    mentions: (rows: ReturnType<typeof nativeRows>): NativeRow[] | undefined => at === undefined ? undefined
      : found.hits.map((h) => rows.row({ id: `${h.type}:${h.id}`, title: h.title, detail: h.type === "run" ? "Agent run" : objectNoun(h.type), lead: symbolLead(OBJECT_ICON[h.type] ?? "link") },
        () => { const next = insertMention(shown, [at, cursor], h); put(editShownMentions(text, next.text).text); })),
  };
}
