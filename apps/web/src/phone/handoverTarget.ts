// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wohin „Give to main agent“ gerade ginge (Issue #1026): Workspace, Anmeldung, Modell, Konto und wo es läuft. Ändert sich
// eines davon, hat `key` einen anderen Wert, und die Zusage für das alte Ziel gilt nicht mehr (scanHandover.ts).
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { takesAccount, type ConfirmedSelection } from "@based/brain";
import { derivedID } from "@based/core";
import { aiConfig } from "../chat/aiConfig.js";
import { pictureTarget, pictureUnavailable } from "../chat/agentPictures.js";
import { attachmentLogin } from "../chat/attachmentTarget.js";
import { serverRuntime } from "../chat/serverRuntime.js";
import { serverLabel } from "../shell/serverChange.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";

export interface HandoverTarget {
  key: string;
  /** Kurzform von `key` ohne lesbaren Inhalt: So nennt der Knopf, welchem Ziel zugestimmt wurde. */ stamp: string;
  workspace: object; model: string | undefined; account: string | undefined; /** „This device“ oder der Server. */ place: string;
  /** Modell und Konto, die der Auftrag mitnimmt. Fehlt, wenn hier niemand sagen kann, welches Modell ihn läse. */ selection: ConfirmedSelection | undefined;
  /** Empfänger für den Bildweg des Gesprächs. */ pictures: ReturnType<typeof pictureTarget>;
  /** Warum dort gerade keine Bilder ankommen. */ refused: string | undefined;
}

/** Ohne eigene Wahl am Main Agent gilt das Standardmodell: das des Servers, wenn er die Nachricht ausführt, sonst das dieses Geräts. */
export function handoverTarget(client: StoreClient): HandoverTarget {
  const agents = client.getState().agents, server = syncConfig.get();
  const pictures = pictureTarget(agents, "");
  const remote = !!server && serverRuntime().reservesQueue();
  const choice = remote ? undefined : aiConfig().taskModel(agents?.main?.model, agents?.main?.account);
  const model = (remote ? pictures.target.model : choice?.ref ?? agents?.main?.model) || undefined;
  const account = choice?.account ?? agents?.main?.account;
  const place = remote ? serverLabel(server.url) : "This device";
  const selection = model?.includes("/") ? { model, ...(account && takesAccount(model) ? { account } : {}), main: { model: agents?.main?.model, account: agents?.main?.account } } : undefined;
  const key = JSON.stringify([attachmentLogin(client), pictures.key, model, account, choice?.source, choice?.program?.source, place]);
  return { key, stamp: derivedID("handover-target-v1", key), workspace: client, model, account, place, selection, pictures, refused: pictureUnavailable(pictures) };
}

const both = (client: StoreClient) => { const { key, refused } = handoverTarget(client); return JSON.stringify([key, refused]); };

/** Das Ziel, solange das Blatt offen ist, und jede Änderung daran. */
export function useHandoverTarget(client: StoreClient | null | undefined, open: boolean): HandoverTarget | undefined {
  const of = open ? client ?? undefined : undefined;
  const subscribe = useCallback((changed: () => void) => {
    if (!of) return () => undefined;
    const ends = [of.subscribe(changed), aiConfig().subscribe(changed), serverRuntime().subscribe(changed), syncConfig.subscribe(changed)];
    return () => { for (const end of ends) end(); };
  }, [of]);
  useSyncExternalStore(subscribe, () => (of ? both(of) : undefined));
  return of && handoverTarget(of);
}

/** Der Name des gewählten Kontos. Bis er da ist, und wenn es ihn nicht gibt, steht das statt einer Kennung da. */
export function useAccountName(account: string | undefined): string | undefined {
  const [known, setKnown] = useState<{ id: string; name: string }>();
  useEffect(() => {
    const at = account ? aiConfig().codingClient()?.opts : undefined;
    if (!account || !at) return;
    let live = true;
    void import("../coding/Accounts.js").then(({ runtimeRequest }) => runtimeRequest<{ accounts?: { id: string; name: string }[] }>(at, "accounts")).then(({ accounts }) => {
      const name = Array.isArray(accounts) ? accounts.find((a) => a.id === account)?.name : undefined;
      if (live && name) setKnown({ id: account, name });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [account]);
  return account && (known?.id === account ? known.name : "Chosen for the main agent");
}
