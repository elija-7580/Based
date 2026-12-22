// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Listen über Personen, Firmen, Deals und Aufnahmen lasen nur neu, wenn sich ein Titel änderte. Ein anderer Wert, ein
// Undo oder eine Änderung von einem anderen Gerät blieb bis dahin unsichtbar.
import { useSyncExternalStore } from "react";
import type { StoreClient } from "../worker/client.js";

export const useObjectRevision = (client: StoreClient): number => useSyncExternalStore(client.subscribeObjects, () => client.objectRevision);
