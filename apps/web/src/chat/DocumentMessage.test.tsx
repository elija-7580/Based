// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { foldTranscript } from "@based/brain";
import { expect, it, vi } from "vitest";
import { mount } from "../shell/testDom.js";
import { ChatMessages } from "./ChatMessages.js";
import { DOCUMENT_MARK } from "./sendMainTurn.js";

function transcript(text: string) {
  const { items } = foldTranscript([{ type: "userMessage", text }]);
  return <ChatMessages items={items} running={false} approvals={[]} empty={null} onRetry={() => undefined} onAnswer={() => undefined} />;
}

it("keeps a document compact, expands as plain text and preserves malformed messages", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const file = { name: "items.csv", text: "row,price\n<b>apple</b>,2.30\n".repeat(1300) };
  const caption = "Compare these" + DOCUMENT_MARK;
  const more = { name: "more.md", text: "# <b>Heading</b>" };
  const view = mount(transcript(caption + JSON.stringify(file) + DOCUMENT_MARK + JSON.stringify(more)));
  try {
    const bubble = () => view.host.querySelector('[data-testid="user-message"]')?.textContent;
    expect(bubble()).toBe("Compare these");
    expect(view.button(file.name)?.getAttribute("aria-expanded")).toBe("false");
    view.press(file.name);
    expect(view.button(file.name)?.getAttribute("aria-expanded")).toBe("true");
    expect(view.host.querySelector("pre")?.textContent).toBe(file.text);
    expect(view.host.querySelector("pre b")).toBeNull();
    expect(view.button(more.name)?.getAttribute("aria-expanded")).toBe("false");
    view.press(more.name);
    expect(view.host.querySelectorAll("pre")[1]?.textContent).toBe(more.text);
    expect(view.host.querySelector("pre b")).toBeNull();
    view.render(transcript(caption + "{"));
    expect(bubble()).toBe(caption + "{");
  } finally { view.unmount(); vi.unstubAllGlobals(); }
});
