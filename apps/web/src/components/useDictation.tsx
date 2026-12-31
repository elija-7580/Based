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
import { DictationMeter } from "./DictationMeter.js";
import { syncConfig } from "../shell/storage.js";
import "./dictation.css";

// Only in memory, scoped to this workspace and login. Re-check the exact
// endpoint on every start. A different destination always needs a new choice.
type Choice = { server: TranscriptionServer | undefined; recognition: ReturnType<typeof speechInput> };
let choices = new WeakMap<object, Choice>();
syncConfig.subscribe(() => { choices = new WeakMap(); });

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
  const workspace = useRef({});
  const key = client ?? workspace.current;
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
  // Startup can already be stopped. Only the recorder's first preview confirms that it is listening.
  const recording = state === "active" && progress?.since !== undefined;
  const waiting = state === "checking" ? "Checking voice models…"
    : state === "stopping" ? progress?.message || "Finishing dictation…" : undefined;
  const label = waiting ?? (recording ? "Finish dictation" : state === "active" ? "Stop microphone setup" : "Dictate");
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
  useEffect(() => {
    reset();
    return syncConfig.subscribe(reset);
  }, [disabled, session]);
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
  const begin = (target: TranscriptionServer | undefined, selected: string) => {
    const el = field.current;
    if (!el || disabled || session.snapshot() || document.hidden) return;
    const Recognition = speechInput(window);
    if (!target && !Recognition) return help("This browser cannot start dictation.");
    session.start(receiver, { text: el.value, start: el.selectionStart, end: el.selectionEnd }, events => {
      choices.set(key, { server: target, recognition: Recognition });
      return target ? recordDictation(target, selected, events)
        : listen(new Recognition!(), selected === "auto" ? navigator.language : selected, events);
    });
  };
  const start = (configure = false) => {
    if (!field.current || disabled || session.snapshot() || probe.current) return;
    const Recognition = speechInput(window);
    const previous = configure ? undefined : choices.get(key);
    const selected = dictationLanguage();
    setLanguage(selected);
    setMac(undefined);
    setDenied(undefined);
    setServer(undefined);
    const offer = (found?: TranscriptionServer) => {
      if (!found && !Recognition) return help("Set up a voice model on your Based server.");
      if (found?.local) setMac(found);
      setServer(found);
      const last = previous?.server;
      const approved = found
        ? last && last.url === found.url && last.local === found.local && last.token === found.token
        : previous && !last && previous.recognition === Recognition;
      if (approved && choices.get(key) === previous) begin(found, selected);
      else setState("explain");
    };
    if (typeof navigator.mediaDevices?.getUserMedia !== "function" || typeof MediaRecorder === "undefined" || typeof OfflineAudioContext === "undefined") {
      if (!Recognition) return help("This browser cannot start dictation.");
      return offer();
    }
    const check = probe.current = new AbortController();
    setState("checking");
    void readyServer(check.signal, previous?.server).catch(() => undefined).then(found => {
      if (check.signal.aborted) return;
      probe.current = undefined;
      if (!found && previous?.server) {
        choices.delete(key);
        return help("Voice model unavailable. Click Dictate to choose again.");
      }
      offer(found);
    });
  };
  const configure = () => {
    if (state !== "idle" && state !== "help") return;
    start(true);
  };
  return {
    active,
    pending: session.snapshot,
    cancel,
    button: <span className="dictation-trigger"
      onContextMenu={e => { e.preventDefault(); configure(); }}
      onClickCapture={e => { if (e.shiftKey && !active) { e.stopPropagation(); configure(); } }}>
      <BasedIconButton label={label} tooltip={active ? label : "Dictate · Shift-click for language and voice settings"}
      icon={<Icon name={recording ? "stop" : "mic"} size={18} />} disabled={disabled || state === "stopping" || state === "checking" || state === "explain"} testID="dictate"
      onClick={() => { if (active) session.stop(); else start(); }} />
    </span>,
    status: state !== "idle" ? <div className="dictation-status" data-testid="dictation-status">
      {progress?.since !== undefined && <DictationMeter since={progress.since} stream={progress.stream} />}
      <span className="t-desc" role="status">
        {waiting ? waiting
          : state === "explain" && server ? (server.local ? "Whisper on this Mac." : "Audio goes to your Based server at " + new URL(server.url, window.location.href).host + ".") + " Based remembers this choice for this session."
          : state === "explain" ? (isTauri() ? "Apple may process what you say to turn it into text." : "Your browser may send audio to its speech service.") + " Based remembers this choice for this session."
          : state === "help" && denied ? DENIED[denied]
          : state === "help" && server ? message
          : state === "help" ? message + " Use the microphone on your keyboard or your device’s dictation shortcut."
          : progress?.message ?? message}
      </span>
      {state === "explain" && <>
        <BasedButton label="Start dictation" onClick={() => begin(server, language)} />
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
