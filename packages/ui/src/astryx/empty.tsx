// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leerzustand (docs/design/elements.md, Abschnitt 4): der eine Baustein für „hier ist noch nichts“. Icon-Kachel,
// ein Titel, ein Satz und höchstens zwei nächste Schritte; der erste kann sein Tastenkürzel als Tastenkappe zeigen.
// Vorbild sind die Leerzustände von Linear und Things: Sie sagen, was hierher kommt, und bieten den Schritt gleich an.
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack } from "@astryxdesign/core/Layout";
import type { ReactNode } from "react";
import { BasedKeys } from "./keys.js";
import { buttonVariant, type BasedButtonVariant } from "./variants.js";

export interface BasedEmptyAction {
  label: string;
  onClick: () => void;
  /** Standard `secondary`; `primary` nur, wenn die Ansicht sonst keine primäre Aktion hat. */
  variant?: BasedButtonVariant;
  /** Tastenkürzel in Register-Schreibweise („Mod+N“, „C“); steht als Tastenkappe im Knopf. */
  keys?: string;
}

export interface BasedEmptyProps {
  title: string;
  /** Ein Satz: was hierher kommt oder was man tun kann. */
  description?: string;
  /** Icon des Bereichs (20 px); steht in einer Kachel über dem Titel. */
  icon?: ReactNode;
  action?: BasedEmptyAction;
  secondary?: BasedEmptyAction;
  testID?: string;
}

export function BasedEmpty({ title, description, icon, action, secondary, testID }: BasedEmptyProps) {
  const button = (a: BasedEmptyAction, fallback: BasedButtonVariant) => (
    <Button key={a.label} label={a.label} size="md" variant={buttonVariant(a.variant ?? fallback)} onClick={a.onClick}
      {...(a.keys ? { children: <>{a.label}<span className="based-button-keys"><BasedKeys keys={a.keys} /></span></> } : {})} />
  );
  const actions = action ? (
    <HStack gap={2} vAlign="center">
      {button(action, "secondary")}
      {secondary ? button(secondary, "ghost") : null}
    </HStack>
  ) : undefined;
  return (
    <section className="based-empty" {...(testID ? { "data-testid": testID } : {})}>
      <EmptyState isCompact title={title}
        {...(description ? { description } : {})}
        {...(icon ? { icon: <span className="based-empty-icon">{icon}</span> } : {})}
        {...(actions ? { actions } : {})} />
    </section>
  );
}
