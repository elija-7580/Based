// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Skills (Elijá 26.12.2026: „wo sind die Skills?“): was Agenten können, eine Zeile je Skill. Ein Klick öffnet
// seine Seite, der Knopf schaltet ihn ein oder aus. Import, Export und die automatische Auswahl für den ganzen Workspace
// stehen weiter unter Settings → Skills & memories; beide Orte lesen dieselbe Datenbank im Agent Brain.
import type { SkillRecord } from "@based/brain";
import { BasedButton, BasedEmpty, BasedListRow } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrainClient } from "../brain/client.js";
import { LoadProblem } from "../components/LoadProblem.js";
import { Icon } from "../icons.js";
import { EmptyDesk } from "../screens/Desk.js";
import { AreaActions } from "../shell/AreaActions.js";
import { objectAttr } from "../shell/objects.js";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";

export function SkillsView({ client: store, state, readOnly, onNavigate }: { client: StoreClient; state: ShellState; readOnly: boolean; onNavigate: (r: Route) => void }) {
  const client = useMemo(() => new BrainClient(store), [store]);
  const [skills, setSkills] = useState<SkillRecord[]>();
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState("");
  const file = useRef<HTMLInputElement>(null);
  // Nur die jüngste Abfrage zählt: eine alte Antwort nähme sonst einen Import oder einen Schalter wieder zurück
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const { exists } = await client.status();
      const next = exists ? await client.skills() : [];
      if (mine !== asked.current) return;
      setSkills(next);
      setFailed(false);
    } catch { if (mine === asked.current) setFailed(true); }
  }, [client]);
  const [importing, setImporting] = useState(false);
  const [changing, setChanging] = useState<ReadonlySet<string>>(new Set());
  const locked = useRef(readOnly);
  locked.current = readOnly;
  useEffect(() => { void load(); }, [load, state.outline]);

  const pick = () => { if (!importing) file.current?.click(); };
  const importFiles = async (files: FileList | null) => {
    // Der Dateidialog kann offen stehen, während der Workspace nur noch lesbar wird
    if (!files?.length || importing || locked.current) return;
    setImporting(true);
    setNote("");
    try {
      const ready: { name: string; bytes: ArrayBuffer }[] = [], unread: string[] = [];
      for (const f of [...files]) {
        try { ready.push({ name: f.name, bytes: await f.arrayBuffer() }); }
        catch { unread.push(`Could not read ${f.name}.`); }
      }
      const r = ready.length ? await client.importSkills(ready) : { imported: [], errors: [] };
      setNote([r.imported.length ? `Imported ${r.imported.map((i) => i.name).join(", ")}.` : "", ...unread, ...r.errors].filter(Boolean).join(" "));
    } catch (e) { setNote(e instanceof Error ? e.message : "Could not import the skill."); }
    finally { setImporting(false); }
    await load();
  };
  const toggle = async (s: SkillRecord) => {
    const set = (enabled: boolean) => setSkills((all) => all?.map((x) => (x.id === s.id ? { ...x, enabled } : x)));
    const failure = `Could not change “${s.name}”.`;
    if (changing.has(s.id)) return;
    setChanging((all) => new Set(all).add(s.id));
    asked.current++;
    set(!s.enabled);
    try { await client.setSkillEnabled(s.id, !s.enabled); setNote((n) => (n === failure ? "" : n)); }
    catch { set(s.enabled); setNote(failure); }
    finally { setChanging((all) => new Set([...all].filter((id) => id !== s.id))); }
    void load();
  };

  return <>
    <AreaActions main={readOnly ? undefined : { label: "Import skill", onClick: pick }}
      more={[{ label: "Skill settings", description: "Automatic picks, export and corrections", onSelect: () => onNavigate({ name: "settings", page: "agent-skills" }) }]} />
    <input ref={file} type="file" accept=".md,.zip" multiple hidden data-testid="team-skill-import" onChange={(e) => { void importFiles(e.target.files); e.target.value = ""; }} />
    {note ? <p className="t-desc team-note" role="status">{note}</p> : null}
    {failed ? <LoadProblem what="skills" retry={() => void load()} />
      : !skills ? <p className="t-desc" role="status">Loading skills…</p>
      : !skills.length ? (
        <BasedEmpty testID="team-skills-empty" figure={<EmptyDesk area="skills" />} title="No skills yet" description={readOnly ? "A skill teaches agents how to do one thing your way. Skills added to this workspace show up here." : "A skill teaches agents how to do one thing your way. Import a SKILL.md, or type /skill in a chat to save what worked there."}
          action={readOnly ? undefined : { label: "Import skill", onClick: pick }} />
      ) : (
        <ul className="team-rows" aria-label="Skills" data-testid="team-skills">
          {skills.map((s) => (
            <BasedListRow key={s.id} as="li" ariaLabel={s.name} title={s.name} description={s.description} icon={<Icon name="tutor" size={16} />}
              data={{ item: s.id, object: objectAttr("page", s.id) }} onClick={() => onNavigate({ name: "page", id: s.id })}
              {...(s.enabled ? {} : { state: "Off" })}
              actions={<>
                <BasedButton label="Open" variant="ghost" ariaLabel={`Open ${s.name}`} onClick={() => onNavigate({ name: "page", id: s.id })} />
                {readOnly ? null : <BasedButton label={s.enabled ? "Turn off" : "Turn on"} variant="ghost" disabled={changing.has(s.id)} ariaLabel={`${s.enabled ? "Turn off" : "Turn on"} ${s.name}`} onClick={() => void toggle(s)} />}
              </>} />
          ))}
        </ul>
      )}
  </>;
}
