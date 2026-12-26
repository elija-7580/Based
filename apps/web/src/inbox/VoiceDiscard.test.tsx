// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Eine nicht gespeicherte Aufnahme ist die einzige Kopie: ein einzelner Klick verwirft sie nicht.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Discard } from "./VoiceNote.js";

it("Verwerfen fragt an Ort und Stelle nach, „Keep recording“ behält die Aufnahme", () => {
  const host = document.body.appendChild(document.createElement("main"));
  const root = createRoot(host);
  const gone = vi.fn();
  const click = (label: string) => flushSync(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!.click());
  flushSync(() => root.render(<Discard onDiscard={gone} />));
  click("Discard unsaved recording");
  click("Keep recording");
  expect(gone).not.toHaveBeenCalled();
  click("Discard unsaved recording");
  click("Discard forever");
  expect(gone).toHaveBeenCalledOnce();
  root.unmount();
  host.remove();
});
