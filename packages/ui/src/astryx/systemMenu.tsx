// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Knopf mit einem Menü des Systems (iPhone-App: `UIMenu`). Der Knopf bleibt der von Based, nur das Menü kommt vom
// Gerät. Steht er im Kopf, öffnet die Leiste des Systems dasselbe Menü über `systemMenuOf`.
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { MenuEntry } from "../native/logic.js";
import { openSystemMenu, registerSystemMenu, systemUI } from "../native/systemUI.js";
import { buttonVariant, type BasedButtonVariant } from "./variants.js";

export function SystemMenuButton({ label, entries, icon, children, variant, size = "md" }: {
  label: string; entries: () => readonly MenuEntry[]; icon?: ReactNode; children?: ReactNode; variant: BasedButtonVariant; size?: "sm" | "md" | "lg";
}) {
  const button = useRef<HTMLButtonElement>(null);
  const latest = useRef(entries);
  useLayoutEffect(() => { latest.current = entries; });
  useLayoutEffect(() => registerSystemMenu(button.current!, () => latest.current()), []);
  return <Button ref={button} label={label} variant={buttonVariant(variant)} size={size} aria-haspopup="menu"
    {...(icon ? { icon, isIconOnly: true } : { endContent: <Icon icon="chevronDown" size="sm" />, ...(children ? { children, width: "100%" } : {}) })}
    onClick={(e) => {
      const { x, y, width, height } = e.currentTarget.getBoundingClientRect();
      void openSystemMenu(systemUI()!, latest.current(), { x, y, width, height });
    }} />;
}
