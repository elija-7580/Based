// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { copyText } from "./copyText.js";
import { askThree } from "./prompts.js";

/**
 * Der Zugang des Gastes hat sich geändert, und mit dem Neuladen geht sein Speicher. Was der Server nicht angenommen hat,
 * bietet der Tab vorher zum Kopieren an. `true`: Es ist kopiert, oder der Gast verzichtet darauf. `false`: abgebrochen,
 * die Seite bleibt.
 */
export async function offerUnsent(text: string, copy: (text: string) => Promise<boolean> = copyText): Promise<boolean> {
  if (!text) return true;
  const rest = { altLabel: "Don’t copy", cancelLabel: "Cancel" };
  let answer = await askThree("Your access changed before it reached the server. Copy it to keep it.", { title: "Some of your text wasn’t sent", okLabel: "Copy text", ...rest });
  while (answer === "ok" && !await copy(text)) {
    answer = await askThree("Couldn’t copy your text. Without a copy it’s gone when this page reloads.", { title: "Your text isn’t copied yet", okLabel: "Try again", ...rest });
  }
  return answer !== "cancel";
}
