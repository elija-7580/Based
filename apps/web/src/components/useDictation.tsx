// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useRef, useState, type RefObject } from "react";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { isTauri } from "../desktop.js";
import { deniedForDictation, openMacSettings, type MacAccessKind } from "../desktop/macAccess.js";
import { insertSpeech, listen, speechInput } from "./dictation.js";
import "./dictation.css";

let explained = false;

/** Darf das Feld den Fokus zurückholen? Nur, wenn er noch im Eingabebereich steht oder nirgends: wer schon anderswo tippt, schreibt dort weiter. */
export function mayRefocus(el: HTMLElement | null): boolean {
  const now = document.activeElement;
  return !!el && (!now || now === document.body || !!(el.closest(".composer") ?? el.closest("form") ?? el).contains(now));
}

const DENIED: Partial<Record<MacAccessKind, string>> = {
  microphone: "macOS doesn't let Based use the microphone. Turn on Based under Microphone, then try again.",
  speech: "macOS doesn't let Based use speech recognition. Turn on Based under Speech Recognition, then try again.",
};

export function useDictation(field: RefObject<HTMLTextAreaElement | null>, update: (text: string) => void, disabled: boolean, scope?: string) {
  const session = useRef<ReturnType<typeof listen> | undefined>(undefined);
  const [state, setState] = useState<"idle" | "explain" | "active" | "stopping" | "help">("idle");
  const [message, setMessage] = useState("");
  // Mac-App: die Freigabe, die macOS verweigert. Dann führt ein Knopf in genau diese Liste der Systemeinstellungen.
  const [denied, setDenied] = useState<MacAccessKind>();
  const active = state === "active" || state === "stopping";
  const cancel = () => {
    session.current?.abort();
    session.current = undefined;
    setState("idle");
  };
  useEffect(() => {
    const hidden = () => { if (document.hidden) cancel(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && session.current) { e.preventDefault(); e.stopPropagation(); cancel(); }
    };
    document.addEventListener("visibilitychange", hidden);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("pagehide", cancel);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", cancel);
      session.current?.abort();
      session.current = undefined;
    };
  }, [scope]);
  useEffect(() => { cancel(); }, [disabled, scope]);

  const start = () => {
    const el = field.current;
    if (!el || disabled || session.current) return;
    const Recognition = speechInput(window);
    const help = (reason: string) => {
      setMessage(reason);
      setDenied(undefined);
      setState("help");
      if (isTauri()) void deniedForDictation().then(setDenied);
      if (mayRefocus(el)) el.focus();
    };
    if (!Recognition) return help("This browser cannot start dictation.");
    if (!explained) return setState("explain");
    const draft = el.value;
    const startAt = el.selectionStart;
    const endAt = el.selectionEnd;
    setState("active");
    setMessage("Starting microphone…");
    let finished = false;
    try {
      const recorder = listen(new Recognition(), navigator.language, {
        preview: (text) => setMessage(text || "Listening…"),
        finish: (words, error) => {
          finished = true;
          session.current = undefined;
          if (field.current !== el) return;
          if (words) {
            const next = el.value === draft ? insertSpeech(draft, startAt, endAt, words) : insertSpeech(el.value, el.value.length, el.value.length, words);
            update(next.text);
            requestAnimationFrame(() => {
              if (field.current === el && el.value === next.text && mayRefocus(el)) {
                el.focus();
                el.setSelectionRange(next.cursor, next.cursor);
              }
            });
          }
          if (error) help(error);
          else setState("idle");
        },
      });
      if (!finished) session.current = recorder;
    } catch { help("This device could not start dictation."); }
  };
  return {
    active,
    cancel,
    button: <BasedIconButton label={active ? "Finish dictation" : "Dictate"} tooltip={active ? "Finish dictation" : "Dictate"}
      icon={<Icon name={active ? "stop" : "mic"} size={18} />} disabled={disabled || state === "stopping"} testID="dictate"
      onClick={() => { if (active) { setState("stopping"); session.current?.stop(); } else start(); }} />,
    status: state !== "idle" ? <div className="dictation-status" data-testid="dictation-status">
      <span className="t-desc" role="status">
        {state === "explain" ? (isTauri() ? "Apple may process what you say to turn it into text." : "Your browser may send audio to its speech service.") + " Review the text before sending."
          : state === "help" && denied ? DENIED[denied]
          : state === "help" ? message + " Use the microphone on your keyboard or your device’s dictation shortcut."
          : state === "stopping" ? "Finishing dictation…" : message}
      </span>
      {state === "explain" && <BasedButton label="Start dictation" onClick={() => { explained = true; start(); }} />}
      {state === "help" && denied && <BasedButton label="Open System Settings" onClick={() => void openMacSettings(denied)} />}
      <BasedButton label={state === "help" ? "Dismiss" : "Cancel"} variant="ghost" onClick={cancel} />
    </div> : null,
  };
}
