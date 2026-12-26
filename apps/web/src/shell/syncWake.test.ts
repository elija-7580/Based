// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import { AWAY_MS, installSyncWake } from "./syncWake.js";

function setup() {
  let time = 0;
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const sync = vi.fn(() => Promise.reject(new Error("offline")));
  const off = installSyncWake({ document: document as unknown as Document }, sync, () => time);
  const show = (state: DocumentVisibilityState, after: number) => {
    time += after;
    document.visibilityState = state;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  return { sync, off, show };
}

describe("Abgleich beim Zurückkommen", () => {
  it("nach längerer Pause läuft gleich eine Runde, nach kurzem Wegsehen nicht", () => {
    const { sync, show } = setup();
    show("hidden", 0);
    show("visible", AWAY_MS - 1);
    expect(sync).not.toHaveBeenCalled();
    show("hidden", 0);
    show("visible", AWAY_MS);
    expect(sync).toHaveBeenCalledTimes(1);
    show("visible", AWAY_MS);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("abgemeldet geschieht nichts mehr", () => {
    const { sync, show, off } = setup();
    off();
    show("hidden", 0);
    show("visible", AWAY_MS);
    expect(sync).not.toHaveBeenCalled();
  });
});
