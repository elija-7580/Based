// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useRef, useState, type RefObject } from "react";
import { BasedButton, BasedIconButton, BasedPicker } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { isTauri } from "../desktop.js";
import { deniedForDictation, openMacSettings, type MacAccessKind } from "../desktop/macAccess.js";
import { insertSpeech, listen, speechInput } from "./dictation.js";
import type { TranscriptionServer } from "../meeting/servers.js";
import { alternativeServer, dictationLanguage, languages, readyServer, recordDictation, rememberLanguage } from "./serverDictation.js";
import "./dictation.css";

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
  const probe = useRef<AbortController | undefined>(undefined);
  const [server, setServer] = useState<TranscriptionServer>();
  const [mac, setMac] = useState<TranscriptionServer>();
  const [language, setLanguage] = useState(dictationLanguage);
  const session = useRef<ReturnType<typeof listen> | undefined>(undefined);
  const [state, setState] = useState<"idle" | "checking" | "explain" | "active" | "stopping" | "help">("idle");
  const [message, setMessage] = useState("");
  // Mac-App: die Freigabe, die macOS verweigert. Dann führt ein Knopf in genau diese Liste der Systemeinstellungen.
  const [denied, setDenied] = useState<MacAccessKind>();
  const active = state === "checking" || state === "active" || state === "stopping";
  const cancel = () => {
    probe.current?.abort();
    probe.current = undefined;
    setServer(undefined);
    setMac(undefined);
    session.current?.abort();
    session.current = undefined;
    setState("idle");
  };
  useEffect(() => {
    const hidden = () => { if (document.hidden) cancel(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (session.current || probe.current)) { e.preventDefault(); e.stopPropagation(); cancel(); }
    };
    document.addEventListener("visibilitychange", hidden);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("pagehide", cancel);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", cancel);
      probe.current?.abort();
      session.current?.abort();
      session.current = undefined;
    };
  }, [scope]);
  useEffect(() => { cancel(); }, [disabled, scope]);

  const alternate = state === "explain" && server?.local ? alternativeServer(server) : undefined;
  const choose = (target: TranscriptionServer) => {
    probe.current?.abort();
    const check = probe.current = new AbortController();
    setState("checking");
    setServer(undefined);
    void readyServer(check.signal, target).catch(() => undefined).then(found => {
      if (check.signal.aborted) return;
      probe.current = undefined;
      if (!found) {
        setMessage("Voice model unavailable. Check the connection and try again.");
        setState("help");
        return;
      }
      setServer(found);
      setState("explain");
    });
  };
  const start = (begin = false) => {
    const el = field.current;
    if (!el || disabled || session.current) return;
    const Recognition = speechInput(window);
    const help = (reason: string) => {
      setMessage(reason);
      setDenied(undefined);
      setState("help");
      if (isTauri()) void deniedForDictation().then(kind => {
        if (!server || kind === "microphone") setDenied(kind);
      });
      if (mayRefocus(el)) el.focus();
    };
    if (!begin) {
      setMac(undefined);
      setDenied(undefined);
      setServer(undefined);
      if (typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined" && typeof OfflineAudioContext !== "undefined") {
        probe.current?.abort();
        const check = probe.current = new AbortController();
        setState("checking");
        void readyServer(check.signal).catch(() => undefined).then(found => {
          if (check.signal.aborted) return;
          probe.current = undefined;
          if (!found && !Recognition) return help("Set up a voice model on your Based server.");
          if (found?.local) setMac(found);
          setServer(found);
          setState("explain");
        });
        return;
      }
      if (!Recognition) return help("This browser cannot start dictation.");
      return setState("explain");
    }
    if (!server && !Recognition) return help("This browser cannot start dictation.");
    const draft = el.value;
    const startAt = el.selectionStart;
    const endAt = el.selectionEnd;
    setState("active");
    setMessage("Starting microphone…");
    let finished = false;
    try {
      const events = {
        preview: (text: string) => setMessage(text || "Listening…"),
        finish: (words: string, error?: string) => {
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
          else { setMac(undefined); setServer(undefined); setState("idle"); }
        },
      };
      const recorder = server ? recordDictation(server, language, events)
        : listen(new Recognition!(), language === "auto" ? navigator.language : language, events);
      if (!finished) session.current = recorder;
    } catch { help("This device could not start dictation."); }
  };
  return {
    active,
    cancel,
    button: <BasedIconButton label={active ? "Finish dictation" : "Dictate"} tooltip={active ? "Finish dictation" : "Dictate"}
      icon={<Icon name={active ? "stop" : "mic"} size={18} />} disabled={disabled || state === "stopping" || state === "checking" || state === "explain"} testID="dictate"
      onClick={() => { if (active) { setState("stopping"); session.current?.stop(); } else start(); }} />,
    status: state !== "idle" ? <div className="dictation-status" data-testid="dictation-status">
      <span className="t-desc" role="status">
        {state === "checking" ? "Checking voice models…"
          : state === "explain" && server ? (server.local ? "Whisper on this Mac." : "Audio goes to your Based server at " + new URL(server.url, window.location.href).host + ".") + " Review the draft before sending."
          : state === "explain" ? (isTauri() ? "Apple may process what you say to turn it into text." : "Your browser may send audio to its speech service.") + " Review the text before sending."
          : state === "help" && denied ? DENIED[denied]
          : state === "help" && server ? message
          : state === "help" ? message + " Use the microphone on your keyboard or your device’s dictation shortcut."
          : state === "stopping" ? "Finishing dictation…" : message}
      </span>
      {state === "explain" && <>
        <BasedButton label="Start dictation" onClick={() => start(true)} />
        <BasedPicker label="Language" brief value={language}
          options={server ? languages : languages.map(l => l.id === "auto" ? { ...l, label: "Device language" } : l)}
          onChange={value => { rememberLanguage(value); setLanguage(value); }} />
      </>}
      {alternate && <BasedButton variant="ghost" label="Use Based server" onClick={() => choose(alternate)} />}
      {mac && !server?.local && (state === "explain" || state === "help") &&
        <BasedButton variant="ghost" label="Use this Mac" onClick={() => choose(mac)} />}
      {state === "help" && denied && <BasedButton label="Open System Settings" onClick={() => void openMacSettings(denied)} />}
      <BasedButton label={state === "help" ? "Dismiss" : "Cancel"} variant="ghost" onClick={cancel} />
    </div> : null,
  };
}
