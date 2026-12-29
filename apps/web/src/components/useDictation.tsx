// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { BasedButton, BasedIconButton, BasedPicker } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { isTauri } from "../desktop.js";
import { deniedForDictation, openMacSettings, type MacAccessKind } from "../desktop/macAccess.js";
import { insertSpeech, listen, speechInput } from "./dictation.js";
import type { TranscriptionServer } from "../meeting/servers.js";
import { alternativeServer, dictationLanguage, languages, readyServer, recordDictation, rememberLanguage } from "./serverDictation.js";
import { draftDictation, type DictationReceiver } from "./draftDictation.js";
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

export function useDictation(field: RefObject<HTMLTextAreaElement | null>, update: (text: string) => void, disabled: boolean, scope?: string, client?: object, recipient?: string) {
  const probe = useRef<AbortController | undefined>(undefined);
  const [server, setServer] = useState<TranscriptionServer>();
  const [mac, setMac] = useState<TranscriptionServer>();
  const [language, setLanguage] = useState(dictationLanguage);
  const session = useMemo(() => draftDictation(client, scope, recipient), [client, scope, recipient]);
  const progress = useSyncExternalStore(session.subscribe, session.snapshot);
  const [local, setState] = useState<"idle" | "checking" | "explain" | "help">("idle");
  const state = progress?.phase ?? local;
  const [message, setMessage] = useState("");
  // Mac-App: die Freigabe, die macOS verweigert. Dann führt ein Knopf in genau diese Liste der Systemeinstellungen.
  const [denied, setDenied] = useState<MacAccessKind>();
  const active = state === "checking" || state === "active" || state === "stopping";
  const reset = () => {
    probe.current?.abort();
    probe.current = undefined;
    setServer(undefined);
    setMac(undefined);
    setState("idle");
  };
  const cancel = () => { session.cancel(); reset(); };
  useEffect(() => {
    const hidden = () => { if (document.hidden) cancel(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (session.snapshot() || probe.current)) { e.preventDefault(); e.stopPropagation(); cancel(); }
    };
    document.addEventListener("visibilitychange", hidden);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("pagehide", cancel);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", cancel);
      probe.current?.abort();
    };
  }, [session]);
  useEffect(() => { reset(); }, [disabled, session]);
  useEffect(() => {
    if (!progress) return;
    probe.current?.abort();
    probe.current = undefined;
    setState("idle");
  }, [!!progress]);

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
  const help = (reason: string) => {
    setMessage(reason);
    setDenied(undefined);
    setState("help");
    if (isTauri()) void deniedForDictation().then(kind => {
      if (!server || kind === "microphone") setDenied(kind);
    });
    if (mayRefocus(field.current)) field.current?.focus();
  };
  const receiver = useMemo<DictationReceiver>(() => ({ current: undefined, recipient }), [session, recipient]);
  useLayoutEffect(() => {
    receiver.current = disabled ? undefined : (anchor, words, error) => {
      const el = field.current;
      if (!el) return;
      if (words && el.value === anchor.text) {
        const next = insertSpeech(anchor.text, anchor.start, anchor.end, words);
        update(next.text);
        requestAnimationFrame(() => {
          if (field.current === el && el.value === next.text && mayRefocus(el)) {
            el.focus();
            el.setSelectionRange(next.cursor, next.cursor);
          }
        });
      }
      if (error) help(error);
      else reset();
    };
    return () => { receiver.current = undefined; };
  });
  // Register the replacement during layout, before the outgoing view's passive cleanup.
  useLayoutEffect(() => { session.attach(receiver, disabled); }, [disabled, session, receiver]);
  useEffect(() => {
    const element = field.current;
    if (!disabled) return () => session.detach(receiver, !!element?.isConnected);
  }, [disabled, session, receiver]);
  const start = (begin = false) => {
    const el = field.current;
    if (!el || disabled || session.snapshot()) return;
    const Recognition = speechInput(window);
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
    session.start(receiver, { text: el.value, start: el.selectionStart, end: el.selectionEnd }, events =>
      server ? recordDictation(server, language, events)
        : listen(new Recognition!(), language === "auto" ? navigator.language : language, events));
  };
  return {
    active,
    pending: session.snapshot,
    cancel,
    button: <BasedIconButton label={active ? "Finish dictation" : "Dictate"} tooltip={active ? "Finish dictation" : "Dictate"}
      icon={<Icon name={active ? "stop" : "mic"} size={18} />} disabled={disabled || state === "stopping" || state === "checking" || state === "explain"} testID="dictate"
      onClick={() => { if (active) session.stop(); else start(); }} />,
    status: state !== "idle" ? <div className="dictation-status" data-testid="dictation-status">
      <span className="t-desc" role="status">
        {state === "checking" ? "Checking voice models…"
          : state === "explain" && server ? (server.local ? "Whisper on this Mac." : "Audio goes to your Based server at " + new URL(server.url, window.location.href).host + ".") + " Review the draft before sending."
          : state === "explain" ? (isTauri() ? "Apple may process what you say to turn it into text." : "Your browser may send audio to its speech service.") + " Review the text before sending."
          : state === "help" && denied ? DENIED[denied]
          : state === "help" && server ? message
          : state === "help" ? message + " Use the microphone on your keyboard or your device’s dictation shortcut."
          : state === "stopping" ? "Finishing dictation…" : progress?.message ?? message}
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
