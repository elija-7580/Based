// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedButton } from "@based/ui/astryx";
import { useState } from "react";
import { copyText } from "../shell/copyText.js";

/** Knopf „Copy setup prompt“ neben Feldern, die eine Einrichtung beim Anbieter verlangen (setupPrompt.ts). */
export function SetupPrompt({ text, disabled, secret = true }: { text: string; disabled?: boolean; /** Am Ende steht ein Geheimnis, das nur der Mensch sieht. */ secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <p className="t-desc conn-setup-prompt" data-testid="setup-prompt">
      <BasedButton variant="secondary" label={copied ? "Copied" : "Copy setup prompt"} disabled={disabled ?? false}
        onClick={() => void copyText(text).then(setCopied)} />
      <span>Let an AI that can use your browser do the setup. You sign in{secret ? ", create the secret and paste it yourself" : " yourself, it gives you the ID"}.</span>
    </p>
  );
}
