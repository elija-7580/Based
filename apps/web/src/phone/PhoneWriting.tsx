// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect } from "react";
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

function revealCaret() {
  const field = activeField();
  const panel = field?.closest<HTMLElement>(".panel");
  const selection = document.getSelection();
  if (!field || !panel || !selection?.rangeCount || !selection.isCollapsed || !field.contains(selection.focusNode)) return;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  const line = rect.height ? rect : field.getBoundingClientRect();
  const bounds = panel.getBoundingClientRect();
  const top = Math.max(bounds.top, window.visualViewport?.offsetTop ?? 0, panel.querySelector(".page-topbar")?.getBoundingClientRect().bottom ?? 0);
  if (line.bottom > bounds.bottom) panel.scrollTop += Math.ceil(line.bottom - bounds.bottom);
  else if (line.top < top) panel.scrollTop -= Math.ceil(top - line.top);
}

// Position only after editing or resizing. Selection handles and manual scroll
// must be free to move away from the caret without snapping back.
function followEditing() {
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (document.documentElement.hasAttribute("data-phone-typing")) revealCaret();
    });
  };
  const resize = new ResizeObserver(schedule);
  function focus() {
    resize.disconnect();
    const panel = activeField()?.closest(".panel");
    if (panel) resize.observe(panel);
  }
  focus();
  document.addEventListener("focusin", focus);
  document.addEventListener("beforeinput", schedule);
  document.addEventListener("keydown", schedule);
  document.addEventListener("compositionend", schedule);
  window.visualViewport?.addEventListener("resize", schedule);
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    document.removeEventListener("focusin", focus);
    document.removeEventListener("beforeinput", schedule);
    document.removeEventListener("keydown", schedule);
    document.removeEventListener("compositionend", schedule);
    window.visualViewport?.removeEventListener("resize", schedule);
  };
}

export function PhoneWriting() {
  useEffect(followEditing, []);
  return (
    <div className="phone-writing" role="group" aria-label="Block actions" data-testid="phone-writing"
      onPointerDown={e => e.preventDefault()}>
      <BasedIconButton label="Blocks" icon={<span aria-hidden="true">/</span>} onClick={() => input("/")} />
      <BasedIconButton label="Indent" icon={<Icon name="forward" />} onClick={() => key("Tab")} />
      <BasedIconButton label="Outdent" icon={<Icon name="back" />} onClick={() => key("Tab", { shiftKey: true })} />
      <BasedIconButton label="To-do" icon={<Icon name="tasks" />} onClick={todo} />
      <BasedIconButton label="Mention" icon={<span aria-hidden="true">@</span>} onClick={() => input("@")} />
      <BasedIconButton label="Undo" icon={<Icon name="restore" />} onClick={() => input(null)} />
    </div>
  );
}
