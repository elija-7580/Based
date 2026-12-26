// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gast-Tab ohne geteilte Seite (der Link gilt noch, aber seine Seite ist weg oder noch nicht da): ein Satz und der Weg
// hinaus, statt der Startseite des Besitzers.
import { BasedEmpty } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { NativeGone } from "../mobile/NativeGone.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { guestGone, leaveGuest } from "./guest.js";

export function GuestEmpty() {
  const title = "Nothing is shared with this link", text = "The page may have been moved or deleted. Ask the owner for a new link.", action = { label: "Open Based", run: () => leaveGuest() };
  const native = useIsPhone() && nativeScreens();
  return (
    <div className="content"><div className="column">
      <BasedEmpty testID="guest-empty" icon={<Icon name="page" />} title={title} description={text} action={{ label: action.label, onClick: action.run }} />
      {native ? <NativeGone pageID="guest" title={title} text={text} action={action} /> : null}
    </div></div>
  );
}

/**
 * Die Seite, die der Gast offen hat, gibt es bei ihm nicht mehr (Runde 3): ein Satz, was geschehen ist, und der Weg
 * weiter – zurück zur geteilten Seite, wenn nur eine Unterseite fehlt, sonst hinaus. Der Titel der Seite bleibt im
 * Kopf stehen (PageView). `known`: der Tab hat die Seite gesehen; sonst war sie nie geteilt.
 */
export function GuestGone({ pageID, known, home }: { pageID: string; known: boolean; home?: { title: string; open: () => void } | undefined }) {
  const gone = guestGone({ known, home });
  const run = gone.action === "home" && home ? home.open : () => leaveGuest();
  const native = useIsPhone() && nativeScreens();
  return (
    <>
      <BasedEmpty testID="guest-gone" icon={<Icon name={known ? "trash" : "page"} />} title={gone.title} description={gone.description} action={{ label: gone.label, onClick: run }} />
      {native ? <NativeGone pageID={"guest/" + pageID} title={gone.title} text={gone.description} symbol={known ? "trash" : "doc.text"} action={{ label: gone.label, run }} /> : null}
    </>
  );
}
