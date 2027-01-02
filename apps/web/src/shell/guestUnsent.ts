// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { copyText } from "./copyText.js";
import { askUser } from "./prompts.js";

/**
 * Der Zugang des Gastes hat sich geändert, und mit dem Neuladen geht sein Speicher. Was der Server nicht angenommen hat,
 * bietet der Tab vorher zum Kopieren an. Gelingt das Kopieren nicht, fragt er noch einmal, statt den Text zu verwerfen.
 */
export async function offerUnsent(text: string, copy: (text: string) => Promise<boolean> = copyText): Promise<void> {
  if (!text) return;
  const cancelLabel = "Don’t copy";
  let wanted = await askUser("Your access changed before it reached the server. Copy it to keep it.", { title: "Some of your text wasn’t sent", okLabel: "Copy text", cancelLabel });
  while (wanted && !await copy(text)) {
    wanted = await askUser("Couldn’t copy your text. Without a copy it’s gone when this page reloads.", { title: "Your text isn’t copied yet", okLabel: "Try again", cancelLabel });
  }
}
