// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { BasedButton, BasedIconButton, BasedPicker } from "@based/ui/astryx";
import { StatusCircle } from "@based/ui";
import { Icon } from "../icons.js";
import { isTauri } from "../desktop.js";
import { deniedForDictation, openMacSettings, type MacAccessKind } from "../desktop/macAccess.js";
import { insertSpeech, listen, speechInput } from "./dictation.js";
import type { TranscriptionServer } from "../meeting/servers.js";
import { alternativeServer, dictationLanguage, languages, readyServer, recordDictation } from "./serverDictation.js";
import { dictationProfile, type DictationProfile, type DictationTarget } from "./dictationChoice.js";
import { draftDictation, type DictationReceiver } from "./draftDictation.js";
import { DictationMeter } from "./DictationMeter.js";
import { syncConfig } from "../shell/storage.js";
import { keyLabel } from "../shell/keyHints.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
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

export function useDictation(field: RefObject<HTMLTextAreaElement | null> | null, update: (text: string) => void, disabled: boolean, scope?: string, client?: object, recipient?: string, voice?: (words: string, language: string) => void) {
  const phone = useIsPhone();
  // Only an explicit second press can send speech. Service timeouts and partial results never do.
  const confirmed = useRef(false);
  const workspace = useRef({});
  const key = client ?? workspace.current;
  const probe = useRef<AbortController | undefined>(undefined);
  const [profile, setProfile] = useState<DictationProfile>();
  const [target, setTarget] = useState<DictationTarget>();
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
    setTarget(undefined);
    setProfile(undefined);
    setState("idle");
  };
  const cancel = () => { confirmed.current = false; session.cancel(); reset(); };
  useEffect(() => {
    const hidden = () => { if (document.hidden) cancel(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", cancel);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", cancel);
      probe.current?.abort();
    };
  }, [session]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || (!session.snapshot() && !probe.current && local === "idle")) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [session, local]);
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
  const help = (reason: string) => {
    setMessage(reason);
    setDenied(undefined);
    setState("help");
    if (isTauri()) void deniedForDictation().then(kind => {
      if (!server || kind === "microphone") setDenied(kind);
    });
    if (mayRefocus(field?.current ?? null)) field?.current?.focus();
  };
  const receiver = useMemo<DictationReceiver>(() => ({ current: undefined, recipient }), [session, recipient]);
  useLayoutEffect(() => {
    receiver.current = disabled ? undefined : (anchor, words, error) => {
      if (voice) {
        const send = confirmed.current;
        confirmed.current = false;
        if (error || !words.trim() || !send) return help(error || "Recording ended. Nothing was sent.");
        reset();
        voice(words, language);
        return;
      }
      const el = field?.current;
      if (!el) return;
      if (words && el.value === anchor.text) {
        const next = insertSpeech(anchor.text, anchor.start, anchor.end, words);
        update(next.text);
        requestAnimationFrame(() => {
          if (field?.current === el && el.value === next.text && mayRefocus(el)) {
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
    const element = field?.current;
    if (!disabled) return () => session.detach(receiver, !!element?.isConnected);
  }, [disabled, session, receiver]);
  const begin = (account: DictationProfile, destination: DictationTarget, found: TranscriptionServer | undefined, selected: string, remember: boolean) => {
    const el = field?.current;
    if ((!el && !voice) || disabled || session.snapshot() || document.hidden) return;
    if (!account.valid()) return reset();
    const Recognition = speechInput(window);
    if (!found && !Recognition) return help("This browser cannot start dictation.");
    confirmed.current = false;
    session.start(receiver, el ? { text: el.value, start: el.selectionStart, end: el.selectionEnd } : { text: "", start: 0, end: 0 }, account.valid, events => {
      if (remember) destination.save(selected);
      return found ? recordDictation(found, selected, events)
        : listen(new Recognition!(), selected === "auto" ? navigator.language : selected, events);
    });
  };
  const start = async (configure = false, change?: TranscriptionServer) => {
    if ((!field?.current && !voice) || disabled || session.snapshot() || probe.current || document.hidden) return;
    const check = probe.current = new AbortController();
    setState("checking");
    setDenied(undefined);
    setServer(undefined);
    setTarget(undefined);
    if (!change) setMac(undefined);
    try {
      const current = change && profile ? profile : dictationProfile(key);
      const account = current instanceof Promise ? await current : current;
      if (check.signal.aborted) return;
      if (!account.valid()) return reset();
      setProfile(account);
      const selected = change ? language : account.previous?.language ?? dictationLanguage();
      setLanguage(selected);
      const canRecord = typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined" && typeof OfflineAudioContext !== "undefined";
      const only = change ?? (configure ? undefined : account.only);
      // A chosen browser service stays chosen even if a server later becomes available.
      const browser = !configure && account.previous && !only;
      const found = canRecord && !browser ? await readyServer(check.signal, only).catch(() => undefined) : undefined;
      if (check.signal.aborted) return;
      if (!account.valid()) return reset();
      if (!found && only) return help("Voice model unavailable. Check your connection or change the voice settings.");
      if (!found && !speechInput(window)) return help(canRecord ? "Set up a voice model on your Based server." : "This browser cannot start dictation.");
      if (found?.local) setMac(found);
      setServer(found);
      const offered = account.target(found);
      const destination = offered instanceof Promise ? await offered : offered;
      if (check.signal.aborted) return;
      if (!account.valid()) return reset();
      setTarget(destination);
      if (!configure && destination.approved()) begin(account, destination, found, selected, false);
      else setState("explain");
    } catch {
      if (!check.signal.aborted) help("Could not check the speech service. Try again.");
    } finally {
      if (probe.current === check) probe.current = undefined;
    }
  };
  const configure = () => {
    if (state === "idle" || state === "help") void start(true);
  };
  const remember = profile?.once ? "" : profile?.persistent
    ? " Based remembers this choice for this workspace on this device." : " Based remembers this choice for this session.";
  return {
    active,
    pending: session.snapshot,
    state,
    recording,
    start,
    sendSpeech: () => {
      if (!voice || !recording || session.snapshot()?.phase !== "active") return;
      confirmed.current = true;
      session.stop();
    },
    cancel,
    button: <span className="dictation-trigger"
      onContextMenu={e => { e.preventDefault(); configure(); }}
      onClickCapture={e => { if (e.shiftKey && !active) { e.stopPropagation(); configure(); } }}>
      {phone && <BasedIconButton label="Dictation settings" icon={<Icon name="settings" size={18} />} disabled={disabled || active || state === "explain"} onClick={configure} />}
      <BasedIconButton label={label} tooltip={active ? label : "Dictate · Shift-click for settings"}
      icon={<Icon name={recording ? "stop" : "mic"} size={18} />} disabled={disabled || state === "stopping" || state === "checking" || state === "explain"} testID="dictate"
      onClick={() => { if (active) session.stop(); else void start(); }} />
    </span>,
    status: state !== "idle" ? <div className="dictation-status" data-testid={voice ? "voice-status" : "dictation-status"}>
      {waiting && <StatusCircle state="running" />}
      {progress?.since !== undefined && <DictationMeter since={progress.since} stream={progress.stream} />}
      <span className="t-desc" role="status">
        {waiting ? waiting
          : state === "explain" && server ? (server.local ? "Whisper on this Mac." : "Audio goes to your Based server at " + new URL(server.url, window.location.href).host + ".") + remember
          : state === "explain" ? (isTauri() ? "Apple may process what you say to turn it into text." : "Your browser may send audio to its speech service.") + remember
          : state === "help" && denied ? DENIED[denied]
          : state === "help" && server ? message
          : state === "help" ? message + " Use the microphone on your keyboard or your device’s dictation shortcut."
          : progress?.message ?? message}
      </span>
      {recording && voice && <span className="t-meta">{keyLabel("Space", true)} to send</span>}
      {state === "explain" && profile && target && <>
        {voice && <span className="t-desc">Press {keyLabel("Space", true)} again to send your words and hear the reply.</span>}
        <BasedButton label={voice ? "Start talking" : "Start dictation"} onClick={() => begin(profile, target, server, language, true)} />
        <BasedPicker label="Language" brief value={language}
          options={server ? languages : languages.map(l => l.id === "auto" ? { ...l, label: "Device language" } : l)}
          onChange={setLanguage} />
      </>}
      {alternate && <BasedButton variant="ghost" label="Use Based server" onClick={() => void start(true, alternate)} />}
      {mac && !server?.local && (state === "explain" || state === "help") &&
        <BasedButton variant="ghost" label="Use this Mac" onClick={() => void start(true, mac)} />}
      {profile?.previous && (state === "explain" || state === "help") &&
        <BasedButton variant="ghost" label="Forget choice" onClick={() => {
          if (profile.forget()) reset();
          else help("Could not forget the choice. Check device storage and try again.");
        }} />}
      {state === "help" && denied && <BasedButton label="Open System Settings" onClick={() => void openMacSettings(denied)} />}
      <BasedButton label={state === "help" ? "Dismiss" : "Cancel"} variant="ghost" onClick={cancel} />
    </div> : null,
  };
}
