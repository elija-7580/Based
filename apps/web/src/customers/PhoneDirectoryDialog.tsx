// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Telefonregister fürs iPhone (Elijá, 13.12.2026: einmal einrichten, dann läuft es im Hintergrund). Der Server bietet
// die Personen als CardDAV-Adressbuch an (apps/server/src/carddav.ts). Hier: QR-Code bzw. Link aufs Profil – am
// iPhone mit der Kamera scannen, in Safari laden, in den Einstellungen installieren. Für Hand-Einrichtung stehen
// Server, Benutzer und Passwort darunter. Nur im Tailnet erreichbar, also braucht das iPhone Tailscale.
import { BasedButton, BasedDialog, BasedField } from "@based/ui/astryx";
import qrcode from "qrcode-generator";
import { useEffect, useState } from "react";
import { serverAccess } from "../mail/store.js";
import { copyText } from "../shell/copyText.js";

interface PhoneSetup { server: string; path: string; username: string; password: string; profile: string; people: number }

function qrDataURL(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }));
}

export function PhoneDirectoryDialog({ onClose }: { onClose: () => void }) {
  const [setup, setSetup] = useState<PhoneSetup>();
  const [problem, setProblem] = useState<string>();
  const [copied, setCopied] = useState<string>();
  useEffect(() => {
    void (async () => {
      const s = await serverAccess();
      if (!s) { setProblem("Connect Based to your server first (Settings → Sync). Your phone gets its contacts from there."); return; }
      const r = await fetch(`${s.url.replace(/\/+$/, "")}/contacts/v1/phone`, { headers: { Authorization: `Bearer ${s.token}` } }).catch(() => undefined);
      if (!r?.ok) { setProblem("Your server doesn't offer contacts yet. Update it, then try again."); return; }
      setSetup(await r.json() as PhoneSetup);
    })();
  }, []);
  const copy = (label: string, text: string) => void copyText(text).then((ok) => setCopied(ok ? label : undefined));
  return (
    <BasedDialog open onClose={onClose} title="Contacts on your iPhone" width={520} testID="phone-dialog"
      subtitle="Set it up once: your phone then keeps the people from Customers and your people database up to date by itself. Read-only, through Tailscale."
      actions={<BasedButton label="Done" variant="primary" onClick={onClose} />}>
      {problem ? <p className="t-desc" role="alert">{problem}</p> : null}
      {setup ? (
        <>
          <img className="phone-qr" src={qrDataURL(setup.profile)} alt="QR code for the contacts profile" width={160} height={160} data-testid="phone-qr" />
          <ol className="t-desc phone-steps">
            <li>On your iPhone, open Tailscale and make sure it is on.</li>
            <li>Scan the code with the camera and open the link in Safari. Allow the download.</li>
            <li>Open Settings, tap “Profile Downloaded” and install “Based contacts”.</li>
          </ol>
          <p className="t-meta" data-testid="phone-count">{setup.people === 1 ? "1 person with a phone number or email" : `${setup.people} people with a phone number or email`}</p>
          <BasedButton label={copied === "link" ? "Link copied" : "Copy link"} onClick={() => copy("link", setup.profile)} />
          <p className="t-desc">Or add it by hand: Settings → Apps → Contacts → Contacts Accounts → Add Account → Other → Add CardDAV Account.</p>
          <BasedField label="Server" value={`${setup.server.replace(/^https?:\/\//, "")}${setup.path}`} onChange={() => undefined} />
          <BasedField label="User name" value={setup.username} onChange={() => undefined} />
          <BasedField label="Password" value={setup.password} onChange={() => undefined} hint="Opens only this address book, nothing else on your server." />
        </>
      ) : null}
    </BasedDialog>
  );
}
