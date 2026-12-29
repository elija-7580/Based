// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Buchungslinks als Werkzeuge: Namen und Beschreibungen für Server und App. Ausgeführt werden sie immer am Server
// (`bookingToolHost`, apps/server/src/booking-routes.ts), der Chat der App ruft sie über HTTP auf (`httpBookingTools`).
import type { JSONValue } from "@based/core";
import type { ToolHost, ToolResult } from "../engine.js";
import type { ToolSpec } from "../messages.js";
import { withOperation } from "../operation.js";
import { deviceZone } from "./ics.js";

export const BOOKING_LIST_TOOL = "booking_link_list", BOOKING_CREATE_TOOL = "booking_link_create", BOOKING_DELETE_TOOL = "booking_link_delete";
const text_ = (description: string) => ({ type: "string", description });
export const BOOKING_TOOL_SPECS: ToolSpec[] = [
  { name: BOOKING_LIST_TOOL, description: "List the user's scheduling links (booking links): title, expiry and how many times were booked. The secret address of a link is only shown once, when it is created.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: BOOKING_CREATE_TOOL,
    description: "Create a scheduling link: a public page where one person picks a free time and books it into the user's Based calendar. Offers slots of the given length inside working hours between two dates; times that are busy in Based or a connected calendar are left out. Returns the address once. Send it with mail_send (which asks the user first) or hand it to the user.",
    inputSchema: { type: "object", properties: {
      title: { type: "string", minLength: 1, maxLength: 100, description: "Meeting title shown on the page, for example Intro call." },
      from: text_("First day offered, YYYY-MM-DD."),
      to: text_("Last day offered (inclusive), YYYY-MM-DD. At most 60 days after from."),
      durationMinutes: { type: "integer", minimum: 5, maximum: 240, description: "Length of each slot in minutes (default 30)." },
      dayStart: text_("Earliest start on each day as HH:MM in the zone (default 09:00)."),
      dayEnd: text_("Latest end on each day as HH:MM in the zone (default 17:00)."),
      weekends: { type: "boolean", description: "Offer Saturday and Sunday too (default false)." },
      zone: text_("IANA time zone of the working hours, for example Europe/Vienna (default: the server's zone)."),
      singleUse: { type: "boolean", description: "True (default): the link is for one booking. False: several people can each book a different time." },
    }, required: ["title", "from", "to"], additionalProperties: false } },
  { name: BOOKING_DELETE_TOOL, description: "Remove a scheduling link by its id from booking_link_list. The page stops working; events already booked stay in the calendar.",
    inputSchema: { type: "object", properties: { id: text_("Link id from booking_link_list.") }, required: ["id"], additionalProperties: false } },
];

export const bookingToolWrites = (name: string) => name === BOOKING_CREATE_TOOL || name === BOOKING_DELETE_TOOL;

/**
 * Die Werkzeuge in der App. `configured`: der Server hat eine öffentliche Adresse; ohne sie bleibt nur die Liste, deren
 * Antwort sagt, was fehlt. Ohne Angabe gilt die Zeitzone dieses Geräts, nicht die des Servers (im Container oft UTC).
 */
export function httpBookingTools(server: { url: string; token: string }, opts: { configured: boolean; fetch?: typeof fetch; zone?: string }): ToolHost {
  const base = server.url.replace(/\/+$/, "");
  const fail = (text: string): ToolResult => ({ text, isError: true });
  return {
    specs: opts.configured ? BOOKING_TOOL_SPECS : BOOKING_TOOL_SPECS.filter((s) => s.name === BOOKING_LIST_TOOL),
    isWrite: bookingToolWrites,
    async call(name: string, input: JSONValue, signal?: AbortSignal): Promise<ToolResult> {
      const args = input !== null && typeof input === "object" && !Array.isArray(input) ? input : {};
      const sent = name === BOOKING_CREATE_TOOL && !args.zone ? { ...args, zone: opts.zone ?? deviceZone() } : args;
      try {
        const res = await (opts.fetch ?? fetch)(base + (bookingToolWrites(name) ? withOperation("/calendar/v1/booking-links/tool") : "/calendar/v1/booking-links/tool"), {
          method: "POST",
          headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ name, input: sent }),
          ...(signal ? { signal } : {}),
        });
        const data = (await res.json().catch(() => ({}))) as { text?: string; isError?: boolean; error?: string };
        if (!res.ok || typeof data.text !== "string") return fail(`Scheduling links failed: ${data.error ?? `HTTP ${res.status}`}`);
        return { text: data.text, isError: data.isError === true };
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") throw e;
        // Beim Anlegen kann der Link trotzdem entstanden sein: erst nachsehen, nicht einfach ein zweites Mal anlegen.
        return fail("Scheduling links failed: the Based server could not be reached." + (name === BOOKING_CREATE_TOOL ? " The link may exist already: check booking_link_list before trying again." : ""));
      }
    },
  };
}
