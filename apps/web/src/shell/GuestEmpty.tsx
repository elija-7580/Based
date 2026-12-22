// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gast-Tab ohne geteilte Seite (der Link gilt noch, aber seine Seite ist weg oder noch nicht da): ein Satz und der Weg
// hinaus, statt der Startseite des Besitzers.
import { BasedEmpty } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { guestGone, leaveGuest } from "./guest.js";

export function GuestEmpty() {
  return (
    <div className="content"><div className="column">
      <BasedEmpty testID="guest-empty" icon={<Icon name="page" />} title="Nothing is shared with this link"
        description="The page may have been moved or deleted. Ask the owner for a new link."
        action={{ label: "Open Based", onClick: () => leaveGuest() }} />
    </div></div>
  );
}

/**
 * Die Seite, die der Gast offen hat, gibt es bei ihm nicht mehr (Runde 3): ein Satz, was geschehen ist, und der Weg
 * weiter – zurück zur geteilten Seite, wenn nur eine Unterseite fehlt, sonst hinaus. Der Titel der Seite bleibt im
 * Kopf stehen (PageView). `known`: der Tab hat die Seite gesehen; sonst war sie nie geteilt.
 */
export function GuestGone({ known, home }: { known: boolean; home?: { title: string; open: () => void } | undefined }) {
  const gone = guestGone({ known, home });
  return (
    <BasedEmpty testID="guest-gone" icon={<Icon name={known ? "trash" : "page"} />} title={gone.title} description={gone.description}
      action={{ label: gone.label, onClick: gone.action === "home" && home ? home.open : () => leaveGuest() }} />
  );
}
