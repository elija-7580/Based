// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, type ReactNode } from "react";
import { BasedIconButton } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import "./writing.css";

const fieldSelector = ".bx2-field[data-editable-id][contenteditable=true]";
function activeField() {
  const field = document.activeElement;
  return field instanceof HTMLElement && field.matches(fieldSelector) ? field : undefined;
}

// Feed the block editor the same operations as a keyboard. It owns the selection,
// commands, transaction grouping and undo history. Never edit the rendered text.
function input(data: "/" | "@" | null) {
  activeField()?.dispatchEvent(new InputEvent("beforeinput", {
    bubbles: true, cancelable: true, inputType: data ? "insertText" : "historyUndo", data,
  }));
}

function key(key: string, modifiers: KeyboardEventInit = {}) {
  activeField()?.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, ...modifiers }));
}

function todo() {
  if (activeField()?.classList.contains("bx2-t-todo")) key("Enter", { metaKey: true });
  else key("4", { code: "Digit4", metaKey: true, altKey: true });
}

// A collapsed range can be empty next to a line break. Measure the adjacent
// character or child on a clone without moving the user's selection.
function caretRect(selection: Selection, field: HTMLElement) {
  const range = selection.getRangeAt(0).cloneRange();
  const rect = range.getBoundingClientRect();
  if (rect.height) return rect;
  const { startContainer: node, startOffset: at } = range;
  const end = node instanceof Text ? node.length : node.childNodes.length;
  if (at < end) range.setEnd(node, at + 1);
  else if (at) range.setStart(node, at - 1);
  const parts = Array.from(range.getClientRects()).filter(r => r.height);
  return (at < end ? parts[0] : parts.at(-1)) ?? field.getBoundingClientRect();
}

function revealCaret() {
  const field = activeField();
  const panel = field?.closest<HTMLElement>(".panel");
  const selection = document.getSelection();
  if (!field || !panel || !selection?.rangeCount || !selection.isCollapsed || !field.contains(selection.focusNode)) return;
  const line = caretRect(selection, field);
  const bounds = panel.getBoundingClientRect();
  const top = Math.max(bounds.top, window.visualViewport?.offsetTop ?? 0, panel.querySelector(".page-topbar")?.getBoundingClientRect().bottom ?? 0);
  if (line.bottom > bounds.bottom) panel.scrollTop += Math.ceil(line.bottom - bounds.bottom);
  else if (line.top < top) panel.scrollTop -= Math.ceil(top - line.top);
}

// Position only after editing or resizing. Selection handles and manual scroll
// must be free to move away from the caret without snapping back.
function followEditing() {
  let frame = 0;
  let reading = false;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!reading && window.visualViewport?.scale === 1 && document.documentElement.hasAttribute("data-phone-typing")) revealCaret();
    });
  };
  function manual(e: Event) {
    if (e.target instanceof Element && e.target.closest(".panel") && !e.target.closest(".bx2-menu")) reading = true;
  }
  function write() {
    reading = false;
    schedule();
  }
  const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
  function focus() {
    reading = false;
    resize?.disconnect();
    const field = activeField();
    if (field) resize?.observe(field);
    const panel = field?.closest(".panel");
    if (panel) resize?.observe(panel);
  }
  // Pointer taps keep focus. When the toolbar itself receives keyboard focus,
  // restore its original range before the chosen command reaches the editor.
  let saved: { field: HTMLElement; range: Range } | undefined;
  function remember(e: FocusEvent) {
    const field = e.target;
    if (!(field instanceof HTMLElement && field.matches(fieldSelector))) return;
    const s = document.getSelection();
    saved = s?.rangeCount && field.contains(s.getRangeAt(0).commonAncestorContainer)
      ? { field, range: s.getRangeAt(0).cloneRange() } : undefined;
  }
  function restore(e: MouseEvent) {
    if (e.target instanceof Node && activeField()?.contains(e.target)) write();
    if (!saved || activeField() || !(e.target instanceof Element && e.target.closest(".phone-writing button"))) return;
    const { field, range } = saved;
    saved = undefined;
    if (!field.isConnected || !field.contains(range.commonAncestorContainer)) return;
    field.focus({ preventScroll: true });
    const s = document.getSelection();
    s?.removeAllRanges();
    s?.addRange(range);
  }
  focus();
  document.addEventListener("touchmove", manual, { passive: true });
  document.addEventListener("wheel", manual, { passive: true });
  document.addEventListener("focusout", remember);
  document.addEventListener("click", restore, true);
  document.addEventListener("focusin", focus);
  document.addEventListener("beforeinput", write);
  document.addEventListener("keydown", write);
  document.addEventListener("compositionend", write);
  window.visualViewport?.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("scroll", schedule);
  return () => {
    cancelAnimationFrame(frame);
    resize?.disconnect();
    document.removeEventListener("touchmove", manual);
    document.removeEventListener("wheel", manual);
    document.removeEventListener("focusout", remember);
    document.removeEventListener("click", restore, true);
    document.removeEventListener("focusin", focus);
    document.removeEventListener("beforeinput", write);
    document.removeEventListener("keydown", write);
    document.removeEventListener("compositionend", write);
    window.visualViewport?.removeEventListener("resize", schedule);
    window.visualViewport?.removeEventListener("scroll", schedule);
  };
}

function turnInto(type: "heading2" | "bulletedList", digit: string) {
  const value = activeField()?.classList.contains("bx2-t-" + type) ? "0" : digit;
  key(value, { code: "Digit" + value, metaKey: true, altKey: true });
}

type Tool = { id: string; label: string; icon: ReactNode; run: () => void };
const icon = (name: IconName) => <Icon name={name} size={22} />;
const marks: Tool[] = [
  { id: "b", label: "Bold", icon: icon("bold"), run: () => key("b", { metaKey: true }) },
  { id: "i", label: "Italic", icon: icon("italic"), run: () => key("i", { metaKey: true }) },
  { id: "u", label: "Underline", icon: icon("underline"), run: () => key("u", { metaKey: true }) },
];
const blocks: Tool[] = [
  { id: "todo", label: "To-do", icon: icon("tasks"), run: todo },
  { id: "bulletedList", label: "Bulleted list", icon: icon("bullets"), run: () => turnInto("bulletedList", "5") },
  { id: "heading2", label: "Heading 2", icon: <span className="phone-writing-letter" aria-hidden="true">H</span>, run: () => turnInto("heading2", "2") },
  { id: "mention", label: "Mention", icon: <span className="phone-writing-letter" aria-hidden="true">@</span>, run: () => input("@") },
  { id: "blocks", label: "Blocks", icon: <span className="phone-writing-letter" aria-hidden="true">/</span>, run: () => input("/") },
];
const moves: Tool[] = [
  { id: "indent", label: "Indent", icon: icon("indent"), run: () => key("Tab") },
  { id: "outdent", label: "Outdent", icon: icon("outdent"), run: () => key("Tab", { shiftKey: true }) },
  { id: "undo", label: "Undo", icon: icon("restore"), run: () => input(null) },
];

/** Was an der Schreibmarke gilt: Blockart und Auszeichnung. Als Text, damit
 *  React nur bei einer echten Änderung neu zeichnet. */
function writingState() {
  const field = activeField();
  if (!field) return "";
  const s = document.getSelection();
  const node = s?.focusNode;
  const at = node instanceof Element ? node : node?.parentElement;
  const on = ["todo", "bulletedList", "heading2"].filter(type => field.classList.contains("bx2-t-" + type));
  if (at && field.contains(at)) on.push(...["b", "i", "u"].filter(mark => at.closest(".bx2-" + mark)));
  return on.join(" ");
}

/** Wo die Schreibmarke steht: Block, Text davor und Text insgesamt. iOS meldet nach jedem Tipp auf die Leiste
 *  „selectionchange“, auch wenn sich nichts bewegt hat; erst ein anderer Wert heißt: weitergegangen oder getippt. */
function caretSpot() {
  const field = activeField(), s = document.getSelection();
  if (!field || !s?.rangeCount || !field.contains(s.focusNode)) return "";
  const before = document.createRange();
  before.setStart(field, 0);
  before.setEnd(s.focusNode!, s.focusOffset);
  return JSON.stringify([field.dataset.editableId, s.isCollapsed, before.toString().length, field.textContent]);
}

function watchState(change: () => void) {
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(change);
  };
  const events = ["selectionchange", "focusin", "beforeinput", "keydown"] as const;
  for (const event of events) document.addEventListener(event, schedule);
  return () => {
    cancelAnimationFrame(frame);
    for (const event of events) document.removeEventListener(event, schedule);
  };
}

/**
 * Die eine Leiste über der Tastatur (Elijá, 24.12.2026: „die formatierung muss besser gemacht werden“): alles in einer
 * Reihe, die seitlich rollt, rechts fest „Hide keyboard“. Ist Text markiert, legt sich
 * die Formatleiste des Editors (Auszeichnung, Link, Farbe, Ask AI, Kommentar) an dieselbe Stelle (writing.css).
 */
export function PhoneWriting() {
  const [state, setState] = useState("");
  useEffect(followEditing, []);
  // „Bold“ ohne markierten Text gilt erst für das nächste Zeichen: bis dahin steht es nur hier, nicht im Text.
  const [next, setNext] = useState<{ at: string; marks: string[] }>({ at: "", marks: [] });
  useEffect(() => watchState(() => {
    setState(writingState());
    setNext(now => now.marks.length && now.at !== caretSpot() ? { at: "", marks: [] } : now);
  }), []);
  const text = state.split(" ");
  const on = [...text.filter(id => !next.marks.includes(id)), ...next.marks.filter(id => !text.includes(id))];
  const press = (tool: Tool) => {
    tool.run();
    if (marks.includes(tool) && document.getSelection()?.isCollapsed)
      setNext(now => ({ at: caretSpot(), marks: now.marks.includes(tool.id) ? now.marks.filter(id => id !== tool.id) : [...now.marks, tool.id] }));
  };
  return (
    <div className="phone-writing" role="group" aria-label="Block actions" data-testid="phone-writing"
      onPointerDown={e => e.preventDefault()}>
      <div className="phone-writing-row">
        {[...blocks, ...marks, ...moves].map(tool => <BasedIconButton key={tool.id} label={tool.label} icon={tool.icon} onClick={() => press(tool)}
          {...(marks.includes(tool) || ["todo", "bulletedList", "heading2"].includes(tool.id) ? { pressed: on.includes(tool.id) } : {})} />)}
      </div>
      <div className="phone-writing-close">
        <BasedIconButton label="Hide keyboard" icon={icon("keyboardDown")} onClick={() => activeField()?.blur()} />
      </div>
    </div>
  );
}
