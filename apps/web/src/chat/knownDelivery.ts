// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// A message under an ID the caller can derive again: pictures and text from a note (issue #1026). Nothing here sends.
import type { RunData } from "@based/brain";
import { derivedID } from "@based/core";

/** The same message arrived before the choice changed. Its ID stays taken, so only other words make a new message. */
export const ARRIVED_ELSEWHERE = "This message already reached the main agent with an earlier model or account. Check the conversation. To send it again, change its text first.";

/** IDs whose run was shown as failed or canceled. Only then may an explicit send use the next one. */
const reported = new Set<string>();

export const endedWithoutAnswer = (status: RunData["status"]): boolean => status === "failed" || status === "cancelled";

export function reportEnded(id: string): void {
  reported.add(id);
}

export const wasReported = (id: string): boolean => reported.has(id);

/** Derived, never random: after a lost reply and a restart the next attempt finds this message instead of adding another. */
export const followUpID = (id: string): string => derivedID("message-retry-v1", id);

/** The first ID in the chain that was not reported as failed. */
export function nextDeliveryID(known: string): string {
  let id = known;
  while (wasReported(id)) id = followUpID(id);
  return id;
}
