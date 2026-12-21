// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gesprächsführung im Chat nach Vorbild Odysseus (github.com/odysseus-dev/odysseus, AGPL-3.0-or-later): Slash-Menü
// über dem Eingabefeld, Hinweis „Editing a message“, Umbenennen-Dialog, Kurzmeldung. Das Eingabefeld selbst
// (components/Composer.tsx) bleibt unverändert: Text kommt über `onDraftChange` herein und über `fillComposer` hinaus.
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedDialog, BasedField, BasedKeys, BasedTextArea, BasedToast } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { CHAT_COMMANDS, filterChatCommands, slashQuery, type ChatCommand, type SkillDraft } from "./commands.js";

/**
 * Text ins Eingabefeld schreiben, als hätte man ihn getippt (React hört auf `input`): Composer besitzt seinen Text
 * selbst; so braucht er keine neue Schnittstelle. Setzt den Cursor ans Ende und fokussiert.
 */
export function fillComposer(inputID: string, text: string) {
  const el = document.getElementById(inputID);
  if (!(el instanceof HTMLTextAreaElement) && !(el instanceof HTMLInputElement)) return;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.focus();
  el.setSelectionRange(text.length, text.length);
}

/** Zustand des Slash-Menüs aus dem Entwurf: Treffer, gewählte Zeile, und ob Esc es für diesen Text geschlossen hat. */
export function useSlashMenu(draft: string, skills: readonly ChatCommand[] = []) {
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string>();
  const query = slashQuery(draft);
  const items: ChatCommand[] = query === undefined || dismissed === draft ? [] : filterChatCommands(query, [...CHAT_COMMANDS, ...skills]);
  useEffect(() => setActive(0), [query]);
  return {
    items,
    active: Math.min(active, Math.max(0, items.length - 1)),
    move: (d: number) => setActive((a) => (items.length ? (a + d + items.length) % items.length : 0)),
    dismiss: () => setDismissed(draft),
  };
}

/** Die Befehle als Auswahlliste über dem Feld (Aussehen wie das Menü; der Fokus bleibt im Feld). */
export function SlashMenu({ items, active, onPick }: { items: readonly ChatCommand[]; active: number; onPick: (c: ChatCommand) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    const row = el?.children[active] as HTMLElement | undefined;
    if (!el || !row) return;
    if (row.offsetTop < el.scrollTop) el.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = row.offsetTop + row.offsetHeight - el.clientHeight;
  }, [active, items.length]);
  if (items.length === 0) return null;
  return (
    <div ref={list} className="chat-slash" role="listbox" aria-label="Commands" data-testid="chat-commands">
      {items.map((c, i) => (
        <div key={c.name} role="option" aria-selected={i === active} className="chat-slash-row" data-active={i === active ? "" : undefined}
          onMouseDown={(e) => { e.preventDefault(); onPick(c); }}>
          <span className="chat-slash-name">/{c.name}{c.hint ? <span className="chat-slash-hint"> {c.hint}</span> : null}</span>
          <span className="chat-slash-desc">{c.description}</span>
          {c.skill ? <span className="chat-slash-kind t-meta">Skill</span> : null}
        </div>
      ))}
      <div className="chat-slash-foot t-meta"><BasedKeys keys="ArrowUp / ArrowDown" /> move <BasedKeys keys="Tab" /> complete <BasedKeys keys="Escape" /> close</div>
    </div>
  );
}

/** Über dem Feld, solange eine frühere Nachricht bearbeitet wird: Senden ersetzt sie und alles danach. */
export function EditingBar({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="chat-editing" role="status" data-testid="chat-editing">
      <span className="t-desc">Editing a message. Sending replaces it and everything after it.</span>
      <BasedButton variant="ghost" label="Cancel" keys="Escape" onClick={onCancel} />
    </div>
  );
}

export const RenameChatDialog = guarded("RenameChatDialog", RenameChatDialogContent);
function RenameChatDialogContent({ open, title, onClose, onRename }: { open: boolean; title: string; onClose: () => void; onRename: (title: string) => void }) {
  const [value, setValue] = useState(title);
  useEffect(() => { if (open) setValue(title); }, [open, title]);
  const submit = () => { onRename(value); onClose(); };
  return (
    <BasedDialog open={open} onClose={onClose} title="Rename chat" form onSubmit={submit} testID="chat-rename"
      actions={<><BasedButton variant="ghost" label="Cancel" onClick={onClose} /><BasedButton variant="primary" label="Rename" keys="Mod+Enter" onClick={submit} /></>}>
      <BasedField label="Name" value={value} onChange={setValue} onEnter={submit} autoFocus />
    </BasedDialog>
  );
}

/** „Save as skill…“: den Entwurf aus dem Austausch prüfen und ändern, dann speichern. */
export const SaveSkillDialog = guarded("SaveSkillDialog", SaveSkillDialogContent);
function SaveSkillDialogContent({ draft, onClose, onSave }: { draft: SkillDraft | undefined; onClose: () => void; onSave: (d: SkillDraft) => Promise<void> }) {
  const [value, setValue] = useState<SkillDraft>({ name: "", description: "", body: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { if (draft) { setValue(draft); setError(undefined); } }, [draft]);
  const submit = () => {
    if (!value.name.trim() || !value.body.trim()) { setError("A skill needs a name and instructions."); return; }
    setBusy(true);
    onSave({ name: value.name.trim(), description: value.description.trim(), body: value.body.trim() })
      .then(onClose, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <BasedDialog open={!!draft} onClose={onClose} title="Save as skill" form onSubmit={submit} testID="chat-save-skill"
      actions={<><BasedButton variant="ghost" label="Cancel" onClick={onClose} /><BasedButton variant="primary" label="Save skill" keys="Mod+Enter" busy={busy} onClick={submit} /></>}>
      <BasedField label="Name" value={value.name} onChange={(name) => setValue((v) => ({ ...v, name }))} autoFocus />
      <BasedField label="When to use it" value={value.description} onChange={(description) => setValue((v) => ({ ...v, description }))} />
      <BasedTextArea label="Instructions" rows={8} value={value.body} onChange={(body) => setValue((v) => ({ ...v, body }))} hint="Based follows these when the skill is on. Type / and the name to use it in a message." error={error} />
    </BasedDialog>
  );
}

/** Eine Kurzmeldung zur Zeit (Export, /compact, Fehler eines Befehls). */
export function useChatToast() {
  const [text, setText] = useState<string>();
  const node = <BasedToast open={!!text} onClose={() => setText(undefined)} testID="chat-toast">{text}</BasedToast>;
  return { show: setText, node };
}
