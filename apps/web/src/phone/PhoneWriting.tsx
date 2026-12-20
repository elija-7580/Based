// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState } from "react";
import { BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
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

export function PhoneWriting() {
  const [formatting, setFormatting] = useState(false);
  useEffect(() => {
    const reset = () => {
      if (!document.documentElement.hasAttribute("data-phone-writing")) setFormatting(false);
    };
    const observer = new MutationObserver(reset);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-phone-writing"] });
    return () => observer.disconnect();
  }, []);
  useEffect(followEditing, []);
  return (
    <div className="phone-writing" role="group" aria-label="Block actions" data-testid="phone-writing"
      onPointerDown={e => e.preventDefault()}>
      <BasedIconButton label="Formatting" pressed={formatting} icon={<strong aria-hidden="true">Aa</strong>}
        onClick={() => setFormatting(value => !value)} />
      {formatting ? <>
        <BasedIconButton label="Bold" icon={<b aria-hidden="true">B</b>} onClick={() => key("b", { metaKey: true })} />
        <BasedIconButton label="Italic" icon={<i aria-hidden="true">I</i>} onClick={() => key("i", { metaKey: true })} />
        <BasedIconButton label="Underline" icon={<u aria-hidden="true">U</u>} onClick={() => key("u", { metaKey: true })} />
        <BasedIconButton label="Heading 2" icon={<strong aria-hidden="true">H₂</strong>} onClick={() => turnInto("heading2", "2")} />
        <BasedIconButton label="Bulleted list" icon={<Icon name="bullets" size={24} />}
          onClick={() => turnInto("bulletedList", "5")} />
        <BasedIconButton label="Finish writing" icon={<Icon name="check" />} onClick={() => activeField()?.blur()} />
      </> : <>
        <BasedIconButton label="Blocks" icon={<span aria-hidden="true">/</span>} onClick={() => input("/")} />
        <BasedIconButton label="Indent" icon={<Icon name="forward" />} onClick={() => key("Tab")} />
        <BasedIconButton label="Outdent" icon={<Icon name="back" />} onClick={() => key("Tab", { shiftKey: true })} />
        <BasedIconButton label="To-do" icon={<Icon name="tasks" />} onClick={todo} />
        <BasedIconButton label="Mention" icon={<span aria-hidden="true">@</span>} onClick={() => input("@")} />
        <BasedIconButton label="Undo" icon={<Icon name="restore" />} onClick={() => input(null)} />
      </>}
    </div>
  );
}
