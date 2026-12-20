// Übersicht aller Tastenkürzel (⇧⌘/ = ⌘?, Hilfe-Menü, ⌘K „Keyboard shortcuts“). Inhalt allein aus dem
// Tastatur-Register (shell/keymap.ts); durchsuchbar, nach Stellen gruppiert.
import { BasedCheck, BasedDialog, BasedField, BasedKeys } from "@based/ui/astryx";
import { useMemo, useState } from "react";
import { readBindings } from "../shell/createPrefs.js";
import { isApple, pinAreaKeys } from "../shell/keyHints.js";
import { groupKeymap, searchKeymap } from "../shell/keymap.js";
import { workspaceKeys } from "../shell/jumpKeys.js";

export function ShortcutSheet({ ai, onClose, commands }: { ai: boolean; onClose: () => void; commands: readonly { id: string; title: string }[] }) {
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useState(() => document.documentElement.hasAttribute("data-pin-area-keys"));
  const [direct] = useState(() => readBindings(commands).direct);
  const label = commands.find(c => c.id === direct)?.title;
  const groups = useMemo(() => {
    const entries = workspaceKeys(ai).map(entry => entry.id === "palette" && label ? { ...entry, label } : entry);
    return groupKeymap(searchKeymap(entries, query));
  }, [ai, query, label]);
  return (
    <BasedDialog open onClose={onClose} title="Keyboard shortcuts" width={760} testID="shortcut-sheet"
      subtitle={`Hold ${isApple() ? "⌘" : "Ctrl"} anywhere to see the keys for where you are.`}>
      <div className="keys-body">
        <BasedField label="Search shortcuts" labelHidden placeholder="Search shortcuts" value={query} onChange={setQuery} autoFocus />
        <BasedCheck label="Always show keyboard hints below lists" checked={pinned} onChange={value => {
          setPinned(value);
          pinAreaKeys(value);
        }} />
        <div className="keys-sheet" tabIndex={0} role="region" aria-label="All shortcuts" data-arrow-nav="off">
          {groups.length === 0 ? <p className="t-desc">No shortcut matches “{query.trim()}”.</p> : null}
          <div className="keys-columns">
            {groups.map((g) => (
              <div key={g.group} className="keys-group" role="group" aria-label={g.group}>
                <div className="keys-group-title t-meta">{g.group}</div>
                {g.entries.map((e) => (
                  <div key={e.id} className="keys-row" data-key-id={e.id}>
                    <span className="keys-label">{e.label}</span>
                    <BasedKeys keys={e.keys} />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </BasedDialog>
  );
}
