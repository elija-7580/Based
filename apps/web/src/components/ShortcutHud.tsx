// Kurzanzeige beim langen Halten von ⌘ (Strg): die Tasten, die an der Stelle gelten, an der man gerade ist
// (Seitenleiste, Text, ausgewählte Blöcke, Datenbank-Tabelle, Menü …), dazu das Wichtigste von überall. Die Stelle
// ergibt sich aus dem Fokus in dem Moment, in dem die Anzeige erscheint (shell/keymap.ts scopeOf).
import { BasedKeys } from "@based/ui/astryx";
import { useMemo, useSyncExternalStore } from "react";
import { keyHints } from "../shell/keyHints.js";
import { chordHint } from "../shell/goKeys.js";
import { areaOf, hudFor, listSupport, scopeOf } from "../shell/keymap.js";
import { workspaceKeys } from "../shell/jumpKeys.js";

/** Angefangene Tastenfolge → Gruppe im Register (shell/keymap.ts), deren Einträge die Folgetasten zeigen. */
const CHORD_GROUP: Record<string, string> = { g: "Go to", s: "Split view" };

export function ShortcutHud({ ai }: { ai: boolean }) {
  const shown = useSyncExternalStore(keyHints.subscribe, keyHints.get);
  // `shown` ist der Auslöser: die Stelle gilt für den Moment, in dem die Anzeige erscheint
  const groups = useMemo(() => {
    if (!shown) return [];
    const focus = document.activeElement;
    // The canvas handles its own keys only on the root. Tool buttons, text and slides own theirs.
    if (focus?.matches(".wb-root:not([data-editing], [data-present], [data-tool=text])")
        && focus.querySelector('[data-testid="board-tool-pen"]:enabled')) {
      return hudFor("global", { ai, area: "Whiteboard" });
    }
    return hudFor(scopeOf(focus), { ai, list: listSupport(focus), area: areaOf(focus) ?? areaOf(document.querySelector("main .panel[data-active], main .panel:not([data-pane])")) });
  }, [shown, ai]);
  // Nach „g“ oder „s“ (shell/goKeys.ts): dieselbe Anzeige, nur mit den Tasten, die jetzt folgen können.
  const chord = useSyncExternalStore(chordHint.subscribe, chordHint.get);
  const chordGroup = chord ? CHORD_GROUP[chord] : undefined;
  const follow = useMemo(() => (chordGroup ? [{ title: chordGroup, entries: workspaceKeys(ai).filter((e) => e.group === chordGroup && e.keys.toLowerCase().startsWith(`${chord} `)) }] : []), [chord, chordGroup, ai]);
  const list = shown ? groups : follow;
  if (!list.length) return null;
  return (
    <div className="keys-hud" data-jumps={!shown && chord === "g" ? "" : undefined} aria-hidden="true" data-testid={shown ? "shortcut-hud" : "chord-hud"}>
      {list.map((g) => (
        <div key={g.title} className="keys-hud-group">
          <div className="keys-group-title t-meta">{g.title}</div>
          {g.entries.map((e) => (
            <div key={e.id} className="keys-row">
              <span className="keys-label">{e.label}</span>
              <BasedKeys keys={e.keys} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
