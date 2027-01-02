// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { ChatPart } from "@based/brain";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingApproval } from "./controller.js";
import { StepRow } from "./ChatMessages.js";
import { repeatsTitle } from "./StepApproval.js";

const part = (toolName: string, detail: string, input: ChatPart["input"] = {}): ChatPart => ({ id: "1", kind: "tool", text: "", toolName, detail, status: "waiting", provisional: false, input: input! });
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  host = document.body.appendChild(document.createElement("main"));
});
afterEach(() => { host.remove(); vi.unstubAllGlobals(); });

async function ask(label: string, step: ChatPart, extra: Partial<PendingApproval>) {
  const root = createRoot(host);
  const approval: PendingApproval = { key: "k", call: { id: "1", name: step.toolName, arguments: step.input! }, resolve: () => undefined, ...extra };
  await act(async () => root.render(<StepRow group={{ id: "1", label, parts: [step] }} undo={undefined} onAnswer={() => undefined} approval={approval} />));
  return () => act(async () => root.unmount());
}
const times = (text: string) => (host.textContent ?? "").split(text).length - 1;

describe("Eine Freigabe im Gespräch", () => {
  it("nennt Schritt und Titel einmal, wenn die Vorschau nichts Neues sagt", async () => {
    const done = await ask("Create page", part("create_page", "Second draft"), { preview: "+ page: “Second draft”" });
    expect(times("Second draft")).toBe(1);
    expect(host.querySelector(".chat-step-row")).toBeNull();
    expect(host.querySelector("[data-testid=tool-card]")?.getAttribute("data-status")).toBe("waiting");
    expect(host.querySelector("[data-testid=tool-card] [data-testid=chat-approval]")).not.toBeNull();
    await done();
  });

  it("zeigt Folgen zwischen Frage und Antwort, sobald sie mehr sagen als der Titel", async () => {
    const preview = "+ page: “Second draft”\n+ paragraph: “Water on Monday” — on “Second draft”";
    const done = await ask("Create page", part("create_page", "Second draft"), { preview });
    const question = host.querySelector(".based-approval-text")!, shown = host.querySelector("[data-testid=request-preview]")!, buttons = host.querySelector(".based-approval-actions")!;
    expect(shown.textContent).toBe(preview);
    // Ohne sichtbare Überschrift braucht der Name eine Rolle, sonst liest ihn kein Vorleseprogramm verlässlich vor.
    expect(shown.getAttribute("role")).toBe("group");
    expect(shown.getAttribute("aria-label")).toBe("What would change");
    expect(question.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(shown.compareDocumentPosition(buttons) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await done();
  });

  it("schreibt „Command“ darüber, wenn ein anders benannter Schritt einen Befehl freigeben lässt", async () => {
    const done = await ask("Read", part("Read package.json", "package.json", { kind: "read" }), { call: { id: "1", name: "rm -rf build", arguments: { kind: "execute" } } });
    expect(host.querySelector("h3")?.textContent).toBe("Command");
    expect(host.querySelector("[data-testid=request-preview]")?.textContent).toContain("rm -rf build");
    await done();
  });

  it("lässt die Überschrift weg, wenn die Frage den Befehl schon so nennt", async () => {
    const done = await ask("Run command", part("rm -rf build", "rm -rf build", { kind: "execute" }), {});
    expect(host.querySelector("h3")).toBeNull();
    expect(host.querySelector("[data-testid=request-preview]")?.getAttribute("aria-label")).toBe("Command");
    await done();
  });

  it("verschweigt nie, was verschwindet oder woanders hinkommt", () => {
    expect(repeatsTitle("+ page: “A”", "A")).toBe(true);
    for (const preview of ["− page: “A”", "− page: “A” (to trash)", "+ page: “A” — on “B”", "~ page: “B” → “A”", "+ page: “A”\nAlso changes: 1 database.", "+ page: “Other”"]) expect(repeatsTitle(preview, "A"), preview).toBe(false);
    expect(repeatsTitle("+ page: “A”", "")).toBe(false);
  });
});
