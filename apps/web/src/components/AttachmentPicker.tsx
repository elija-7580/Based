// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useImperativeHandle, useRef, type Ref } from "react";
import { BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";

/** Öffnet die Auswahl von anderswo (Menü „+“ im schmalen Eingabefeld), mit demselben Ziel wie der Knopf selbst. */
export interface AttachmentOpener { open: () => void }

type Props = {
  draft: object; recipient: string | undefined; disabled: boolean; accept: string; label: string;
  icon: "attach" | "image" | "turnInto"; tooltip: string; multiple?: boolean;
  onChoose: (files: File[]) => void;
  opener?: Ref<AttachmentOpener> | undefined;
};

/** A chooser may return after a conversation or account change. Never redirect its files. */
export function AttachmentPicker({ draft, recipient, disabled, accept, label, icon, tooltip, multiple = false, onChoose, opener }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<{ draft: object; recipient: string | undefined } | null>(null);
  const open = () => {
    if (disabled) return;
    target.current = { draft, recipient };
    input.current?.click();
  };
  useImperativeHandle(opener, () => ({ open }));
  return <>
    <BasedIconButton label={label} tooltip={tooltip} icon={<Icon name={icon} size={20} />} disabled={disabled} onClick={open} />
    <input ref={input} hidden multiple={multiple} type="file" accept={accept} disabled={disabled}
      onChange={event => {
        const chosen = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        const original = target.current;
        target.current = null;
        if (chosen.length && !disabled && original?.draft === draft && original.recipient === recipient) onChoose(chosen);
      }} />
  </>;
}
