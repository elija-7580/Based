// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das eine Häkchen „Use on all my devices“ in jedem Formular, das ein Geheimnis entgegennimmt (Verbindung,
// API-Schlüssel, Kalender-Link). Elijá, 22.12.2026: für Neues ist es an. Es erscheint nur, wenn der Based-Server das
// kann und dieses Gerät dort etwas ablegen darf; sonst bleibt alles wie bisher auf dem Gerät.
import { BasedCheck } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { serverPlace } from "./model.js";
import { sharedAccounts } from "./shared.js";

export const SHARE_LABEL = "Use on all my devices";

export interface Share { offered: boolean; on: boolean; set(on: boolean): void }

/** `possible`: ließe sich gerade das teilen, was im Formular steht? `initial`: Stand, bis jemand klickt. */
export function useShare(possible = true, initial = true): Share {
  const client = sharedAccounts();
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const [chosen, setChosen] = useState<boolean>();
  useEffect(() => { void client.refresh(); }, [client]);
  const offered = possible && state.available && state.manage;
  return { offered, on: offered && (chosen ?? initial), set: setChosen };
}

/** `then`: was die anderen Geräte und Agenten damit können, als Satz. */
export function ShareCheck({ share, then, disabled = false }: { share: Share; then: string; disabled?: boolean }) {
  if (!share.offered) return null;
  return <BasedCheck label={SHARE_LABEL} checked={share.on} disabled={disabled} onChange={share.set}
    description={share.on ? `Stored encrypted on ${serverPlace(sharedAccounts().url())}. ${then}` : "Stays encrypted on this device. Your other devices and your server cannot use it."} />;
}
