// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { formatAddress, type MailSendInput } from "@based/brain/mail";
import type { MailDraft } from "./store.js";

export interface DeliveryChoice {
  mode: "now" | "10" | "30" | "later";
  day: string;
  time: string;
}

const two = (n: number) => String(n).padStart(2, "0");
const dateString = (d: Date) => [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join("-");
const timeString = (d: Date) => two(d.getHours()) + ":" + two(d.getMinutes());

export function deliveryPreset(when: "tomorrow" | "hour", now = new Date()): DeliveryChoice {
  const date = new Date(now);
  if (when === "hour") date.setTime(date.getTime() + 3_600_000);
  else {
    date.setDate(date.getDate() + 1);
    date.setHours(9, 0);
  }
  return { mode: "later", day: dateString(date), time: timeString(date) };
}

/**
 * Wie die Mail hinausgeht. Ohne eigene Wahl gilt, was das Absenderkonto kann: zehn Sekunden zum Zurücknehmen, sonst
 * sofort. Eine eigene Wahl bleibt stehen, auch wenn das neue Konto sie nicht kennt – „später“ darf nie „sofort“ werden.
 */
export const deliveryChoice = (chosen: DeliveryChoice | undefined, preset: DeliveryChoice, available: boolean): DeliveryChoice =>
  chosen ?? { ...preset, mode: available ? "10" : "now" };

/** Never let Date silently move a nonexistent local time (e.g. a spring DST gap) to a different hour. */
export function deliveryTime({ day, time }: DeliveryChoice): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return;
  const date = new Date(day + "T" + time + ":00");
  if (dateString(date) === day && timeString(date) === time) return date.getTime();
}

export const deliveryZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export const deliveryDate = (at: number, timeZone = deliveryZone()) =>
  new Date(at).toLocaleDateString("en-US", { timeZone, year: "numeric", month: "short", day: "numeric" }) + ", "
  + new Date(at).toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

/** Restored text already includes the confirmed signature. Keep signed HTML only while that text is unchanged. */
export function deliveryDraft(input: MailSendInput): MailDraft {
  const files = input.attachments?.map(file => new File([
    Uint8Array.from(atob(file.base64), c => c.charCodeAt(0)),
  ], file.filename, { type: file.contentType }));
  const to = input.to.map(formatAddress).join(", ");
  const cc = input.cc?.map(formatAddress).join(", ") ?? "";
  const bcc = input.bcc?.map(formatAddress).join(", ") ?? "";
  return {
    mode: "new", accountId: input.accountId, ...(input.from ? { from: { accountId: input.accountId, ...input.from } } : {}), to, cc, bcc, showCc: !!(cc || bcc), subject: input.subject,
    text: input.text, initial: "", replyTo: input.replyTo, signature: false,
    ...(input.html ? { restoredHTML: input.html } : {}), ...(files?.length ? { files } : {}),
  };
}
