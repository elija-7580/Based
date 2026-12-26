// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vor der Freigabe einer Mail: Wer bekommt sie wirklich? Dieselbe Prüfung überall, wo Allow steht.
import { useEffect, useState } from "react";
import { mailEnvelope, type MailEnvelope } from "@based/brain/mail";
import { mailApi } from "../mail/store.js";

export const MAIL_UNCHECKED = "Could not check who gets this mail. You can allow it once Based reaches your mail.";

export const MAIL_TOOLS = new Set(["mail_send", "mail_draft"]);

/**
 * Konto und Empfänger, mit denen die Mail wirklich hinausgeht: aus demselben Code, der sie sendet (`mailEnvelope`).
 * Nur aus den Angaben des Agenten gelesen fehlten die Cc einer Antwort an alle und das absendende Konto.
 */
export function useMailEnvelope(tool: string | undefined, input: unknown): { needed: boolean; envelope?: MailEnvelope | undefined; failed: boolean } {
  const needed = !!tool && MAIL_TOOLS.has(tool);
  const asked = needed && input && typeof input === "object" ? JSON.stringify(input) : "";
  const [found, setFound] = useState<{ asked: string; envelope: MailEnvelope }>();
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!asked) return;
    let live = true, again: ReturnType<typeof setTimeout> | undefined;
    // Ohne Netz oder während die Mail noch lädt: von selbst wieder versuchen, Allow wartet so lange.
    const check = () => void mailApi().then((mail) => mail && mailEnvelope(mail, JSON.parse(asked))).catch(() => undefined).then((envelope) => {
      if (!live) return;
      if (envelope) { setFound({ asked, envelope }); return; }
      setFailed(asked);
      again = setTimeout(check, 5000);
    });
    check();
    // Kommt dieselbe Mail später wieder, wird neu geprüft: Konto oder Empfänger können sich geändert haben.
    return () => { live = false; clearTimeout(again); setFound(undefined); };
  }, [asked]);
  const envelope = asked && found?.asked === asked ? found.envelope : undefined;
  return { needed, envelope, failed: needed && !envelope && failed === asked };
}
