// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gast-Tab ohne geteilte Seite (der Link gilt noch, aber seine Seite ist weg oder noch nicht da): ein Satz und der Weg
// hinaus, statt der Startseite des Besitzers.
import { BasedEmpty } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { leaveGuest } from "./guest.js";

export function GuestEmpty() {
  return (
    <div className="content"><div className="column">
      <BasedEmpty testID="guest-empty" icon={<Icon name="page" />} title="Nothing is shared with this link"
        description="The page may have been moved or deleted. Ask the owner for a new link."
        action={{ label: "Open Based", onClick: () => leaveGuest() }} />
    </div></div>
  );
}
