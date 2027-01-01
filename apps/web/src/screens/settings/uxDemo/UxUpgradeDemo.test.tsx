// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Theme } from "@astryxdesign/core/theme";
import { astryxThemes } from "../../../astryxTheme.js";
import { DEFAULT_APPEARANCE } from "../../../appearance.js";
import { UxUpgradeDemo } from "./UxUpgradeDemo.js";

it("renders all seven interactive UX upgrade workbenches without error", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  try {
    flushSync(() => {
      root.render(
        <Theme theme={astryxThemes.comfortable} mode="light">
          <UxUpgradeDemo appearance={DEFAULT_APPEARANCE} onChangeAppearance={onChange} />
        </Theme>,
      );
    });
    expect(host.querySelector('[data-testid="ux-upgrade-demo"]')).not.toBeNull();
    expect(host.textContent).toContain("Collapse the 464 px Double-Rail");

    const clickTab = (prefix: string) => {
      const tab = [...host.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.includes(prefix)) as HTMLElement | undefined;
      expect(tab).toBeDefined();
      flushSync(() => tab!.click());
    };

    clickTab("2 · Contextual");
    expect(host.textContent).toContain("Contextual Command Bar");

    clickTab("3 · Home");
    expect(host.textContent).toContain("Calm Daily Home");

    clickTab("4 · Mail");
    expect(host.textContent).toContain("Superhuman Split Inbox");

    clickTab("5 · Tasks");
    expect(host.textContent).toContain("Linear-Grade Single-Key Triage");

    clickTab("6 · Calendar");
    expect(host.textContent).toContain("1-Gesture Time-Blocking");

    clickTab("7 · Feel");
    expect(host.textContent).toContain("Native Tactile Mechanics");
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
});
