// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SaveSkillDialog } from "./ChatTools.js";
import type { SkillDraft } from "./commands.js";

it("leaves the focus alone until a draft opens the dialog", () => {
  // Arrange
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  const show = (draft: SkillDraft | undefined) => act(() => root.render(<SaveSkillDialog draft={draft} onClose={() => undefined} onSave={async () => undefined} />));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    // Act
    show(undefined);
    // Assert
    expect(focus).not.toHaveBeenCalled();
    // Act
    show({ name: "Packing list", description: "", body: "Pack." });
    // Assert
    expect(document.querySelector("dialog")!.open).toBe(true);
    expect(document.querySelector("input")!.value).toBe("Packing list");
  } finally { focus.mockRestore(); act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
