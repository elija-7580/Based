// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { NewContactDialog } from "./parts.js";

it("keeps a suggested company and reminder opt-in until the person is confirmed", async () => {
  const customers = vi.fn(async () => ({ id: "ada", existed: false }));
  const client = { customers } as unknown as StoreClient;
  const done = vi.fn();
  const view = mountView(<NewContactDialog client={client} onClose={() => {}} onDone={done}
    suggestion={{ name: "Ada", email: "ada@sampleco.org", context: "Review before sharing." }} />);
  try {
    expect(customers).not.toHaveBeenCalled();
    view.type("Name", "Ada Jones");
    view.press("Create person");
    await vi.waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(customers).toHaveBeenCalledWith({ op: "acceptSuggestion", name: "Ada Jones", email: "ada@sampleco.org", linkCompany: false, rhythm: "" });
  } finally { view.close(); }
});
