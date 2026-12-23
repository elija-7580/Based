// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useReturnFocus } from "@based/ui/native";
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";

function Form() {
  const field = useRef<HTMLInputElement>(null);
  useReturnFocus();
  useEffect(() => field.current?.focus(), []);
  return <input aria-label="Name" ref={field} />;
}

test("nach dem Schließen kommt der Fokus zurück, aber nicht mehr, wenn er inzwischen woanders stand", async () => {
  const opener = document.createElement("button");
  const row = document.createElement("button");
  const host = document.createElement("div");
  document.body.append(opener, host, row);
  const root = createRoot(host);
  const late = () => new Promise((r) => setTimeout(r, 300));
  try {
    opener.focus();
    flushSync(() => root.render(<Form />));
    flushSync(() => root.render(null));
    await vi.waitFor(() => expect(document.activeElement).toBe(opener), { interval: 5 });
    // Verliert der Dialog den Fokus erst beim Ausblenden, holt ihn der zweite Versuch noch
    opener.blur();
    await late();
    expect(document.activeElement).toBe(opener);

    flushSync(() => root.render(<Form />));
    flushSync(() => root.render(null));
    await vi.waitFor(() => expect(document.activeElement).toBe(opener), { interval: 5 });
    row.focus();
    row.remove(); // z. B. mit der Tastatur verschoben: die Hülle wählt die nächste Zeile
    await late();
    expect(document.activeElement).toBe(document.body);
  } finally { root.unmount(); opener.remove(); host.remove(); row.remove(); }
});
