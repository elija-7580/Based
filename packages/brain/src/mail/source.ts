// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kennung einer Mail-Unterhaltung im Workspace (Verbindungen, Aufgaben): undurchsichtig, aus Konto und Unterhaltung
// abgeleitet. Welche Unterhaltung dahinter steht, löst nur der Mail-Server auf (apps/server/src/mail/tasks.ts).
import { derivedID } from "@based/core";

export const mailSourceID = (accountID: string, threadID: string): string => "mail:" + derivedID("mail-thread", accountID, threadID);
