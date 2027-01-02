// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID, type WorkspaceStore } from "@based/core";
import { allPeople } from "../crm/customers.js";
import type { BriefingItem } from "../home/sourceState.js";
import { withIDs } from "../memory/commitmentScope.js";

/** Compare addresses without carrying one into a briefing item. */
export const senderKey = (address: string): string => derivedID("mail-sender", address.trim().toLowerCase());

/** Match the sender address with the people in this workspace. A link says what a mail is about, not who wrote it.
 * Two people with one address, or a linked person with another address, stay open until the user decides. */
export function senderIdentity(store: WorkspaceStore): (item: BriefingItem) => BriefingItem {
  let people: Map<string, string | undefined> | undefined;
  return item => {
    const { senderID } = item;
    if (item.direction !== "in" || !senderID) return item;
    const known = people ??= new Map(allPeople(store).map(p => [p.id, p.email ? senderKey(p.email) : undefined]));
    const senders = [...known].flatMap(([id, key]) => key === senderID ? [id] : []);
    const linked = item.contactID ? [item.contactID] : item.candidates?.contactID ?? [];
    if (!linked.length) return senders.length ? withIDs(item, "contactID", senders) : item;
    const matching = linked.filter(id => senders.includes(id));
    if (matching.length) return matching.length === linked.length ? item : withIDs(item, "contactID", matching);
    // No address on file is no contradiction. A different or foreign address is.
    if (!senders.length && linked.some(id => !known.get(id))) return item;
    return { ...withIDs(item, "contactID", [...new Set([...linked, ...senders])]), reply: "ambiguous" };
  };
}
