// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste in Mail: Konten, die nur im lokalen Server dieser Mac-App liegen (./macAccounts.ts). Ein Klick fragt einmal
// und legt das Konto am Based-Server an. Ohne solche Konten steht hier nichts.
import { useState, useSyncExternalStore } from "react";
import type { MailAccount } from "@based/brain/mail";
import { BasedConfirm, BasedNavRow } from "@based/ui/astryx";
import { serverLabel } from "../connections/model.js";
import { Icon } from "../icons.js";
import { AreaSection } from "../shell/areaSidebar.js";
import { macMailAccounts } from "./macAccounts.js";
import type { MailStore } from "./store.js";

export const useMacAccounts = () => useSyncExternalStore(macMailAccounts().subscribe, macMailAccounts().getState);

/** Was der Klick tut, in einem Satz. Google-Anmeldungen gehören dem Server, der sie bekommen hat. */
export const shareText = (a: Pick<MailAccount, "email">, store: Pick<MailStore, "serverURL">) =>
  `Based copies the sign-in for ${a.email} to ${serverLabel(store.serverURL())} and stores it encrypted there. Mail then works on all your devices and on the web.`;

export async function shareMacAccount(a: MailAccount, store: MailStore): Promise<void> {
  try {
    await macMailAccounts().share(a.id);
    store.notify(`${a.email} is now on all your devices.`);
  } catch (e) { store.notify(e instanceof Error ? e.message : String(e), "error"); }
}

export function MacAccounts({ store }: { store: MailStore }) {
  const accounts = useMacAccounts();
  const [asked, setAsked] = useState<MailAccount>();
  if (!accounts.length && !asked) return null;
  return (
    <>
      <AreaSection label="Only on this Mac">
        {accounts.map((a) => <BasedNavRow key={a.id} label={a.email} icon={<Icon name="mail" size={16} filled={false} />} onClick={() => setAsked(a)} testID="mail-mac-account" />)}
      </AreaSection>
      <BasedConfirm open={!!asked} onClose={() => setAsked(undefined)} title={`Use ${asked?.email ?? "this account"} on all devices?`} actionLabel="Use on all devices" danger={false}
        description={asked ? shareText(asked, store) : ""} onConfirm={async () => { if (asked) await shareMacAccount(asked, store); setAsked(undefined); }} />
    </>
  );
}
