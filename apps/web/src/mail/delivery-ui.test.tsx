// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DeliveryPicker } from "./ScheduledMail.js";
import { deliveryZone } from "./delivery.js";

it("shows local date, time, zone and server requirement only when scheduling", () => {
  const render = (mode: "10" | "later") => renderToStaticMarkup(<DeliveryPicker
    choice={{ mode, day: "2027-12-15", time: "14:00" }} busy={false} error="" onChange={() => undefined} />);
  expect(render("10")).toContain("10 s to undo");
  expect(render("10")).not.toContain("YYYY-MM-DD");
  const later = render("later");
  expect(later).toContain("2027-12-15");
  expect(later).toContain("14:00");
  expect(later).toContain(deliveryZone());
  expect(later).toContain("Keep the Based server running");
});
