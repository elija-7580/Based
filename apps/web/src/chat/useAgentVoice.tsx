// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isRunFinished, type AgentSnapshot } from "@based/brain";
import { pastedSecret } from "@based/brain/secrets";
import { BasedAgentMark, BasedButton, BasedIconButton } from "@based/ui/astryx";
import { mainDraftKey } from "../components/RequestComposer.js";
import { draftDictation } from "../components/draftDictation.js";
import { useDictation } from "../components/useDictation.js";
import { isGuest } from "../shell/guest.js";
import { keyLabel } from "../shell/keyHints.js";
import { syncConfig } from "../shell/storage.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { VoiceCall, type CallPhase } from "./call.js";
import { sendMainTurn } from "./sendMainTurn.js";
import { listenForTalk } from "./talkKey.js";
import { viewContextPrompt } from "./viewContext.js";

const noop = () => undefined;
type Round = { call: VoiceCall; id?: string };

/** A press to listen, a second to send. Never use a draft, attachment or unsolicited reply as speech. */
export function useAgentVoice(client: StoreClient, enabled: boolean, context: boolean, snap?: AgentSnapshot) {
  const draft = useMemo(() => draftDictation(client, mainDraftKey, "main"), [client]);
  const dictating = useSyncExternalStore(draft.subscribe, draft.snapshot);
  const round = useRef<Round | undefined>(undefined);
  const [phase, setPhase] = useState<CallPhase>("ended");
  const [problem, setProblem] = useState("");
  const [answer, setAnswer] = useState<string>();
  const channel = useRef<{ context: string | undefined; model: string | undefined; account: string | undefined } | undefined>(undefined);
  const end = () => {
    const current = round.current;
    round.current = undefined;
    current?.call.end();
    setAnswer(undefined);
    setPhase("ended");
  };
  const heard = async (words: string, language: string) => {
    const state = client.getState(), target = channel.current;
    channel.current = undefined;
    if (!enabled || document.hidden || !state.ready || state.status.state === "readonly" || isGuest() || draft.snapshot()) return;
    if (!target || target.context !== (context ? viewContextPrompt() : undefined) ||
      state.agents?.main.model !== target.model || state.agents?.main.account !== target.account)
      return setProblem("The view or model changed. Nothing was sent.");
    if (pastedSecret(words)) return setProblem("That sounds like a private key. Nothing was sent.");
    if (!tasksRuntime(client).canConverse()) return setProblem("Choose a model to talk to your main agent.");
    const synth = globalThis.speechSynthesis;
    const lang = language === "auto" ? navigator.language : language;
    let utterance: SpeechSynthesisUtterance | undefined;
    const call = new VoiceCall({
      say: async text => {
        const run = await sendMainTurn(client, text, target.context);
        if (round.current?.call === call) round.current.id = run.id;
        return run.id;
      },
      // Leaving voice mode silences the device. Only the conversation's Stop cancels a real job.
      stop: noop,
      hush: () => {
        if (!utterance) return;
        utterance.onend = utterance.onerror = null;
        utterance = undefined;
        synth?.cancel();
      },
      speak: (text, done) => {
        const unavailable = () => {
          if (round.current?.call !== call) return;
          utterance = undefined;
          end();
          setProblem("Read the answer in the chat. Local speech is unavailable.");
        };
        if (!synth || typeof SpeechSynthesisUtterance !== "function") return unavailable();
        try {
          const line = new SpeechSynthesisUtterance(text);
          // An empty list doesn't guarantee that the default voice stays on this device.
          const local = synth.getVoices().filter(v => v.localService && v.lang.split("-")[0] === lang.split("-")[0]);
          const voice = local.find(v => v.lang === lang) ?? local[0];
          if (!voice) return unavailable();
          line.voice = voice;
          line.lang = lang;
          line.onend = () => {
            if (utterance !== line) return;
            utterance = undefined;
            done();
          };
          line.onerror = () => { if (utterance === line) unavailable(); };
          utterance = line;
          synth.speak(line);
        } catch { unavailable(); }
      },
      changed: (next, message) => {
        if (round.current?.call !== call) return;
        if (next === "listening") { end(); if (message) setProblem(message); }
        else setPhase(next);
      },
    });
    round.current = { call };
    await call.heard(words);
    if (round.current?.call === call) setAnswer(round.current.id);
  };
  const capture = useDictation(null, noop, !enabled || !!dictating, undefined, client, undefined, heard);
  const active = phase !== "ended";
  useEffect(() => {
    // Some browsers start loading their voice list only on the first request.
    if (capture.recording) {
      try { globalThis.speechSynthesis?.getVoices(); } catch { /* The reply remains readable. */ }
    }
  }, [capture.recording]);
  const run = answer ? snap?.runs.find(r => r.id === answer)?.data : undefined;
  useEffect(() => {
    if (!answer || !run || round.current?.id !== answer) return;
    if (run.status === "needsYou" || (isRunFinished(run.status) && run.status !== "done")) end();
    else if (run.status === "done") round.current.call.answered(answer, run.result ?? "", true);
  }, [answer, run]);
  const cancel = () => { channel.current = undefined; capture.cancel(); end(); setProblem(""); };
  const toggle = () => {
    if (!enabled || document.hidden) return;
    if (capture.recording) return capture.sendSpeech();
    if (capture.state === "explain" || capture.state === "stopping") return;
    if (capture.active || active) return cancel();
    if (draft.snapshot()) return setProblem("Finish dictation before talking to the main agent.");
    if (!tasksRuntime(client).canConverse()) return setProblem("Choose a model to talk to your main agent.");
    setProblem("");
    channel.current = { context: context ? viewContextPrompt() : undefined, model: snap?.main.model, account: snap?.main.account };
    void capture.start();
  };
  const current = useRef({ toggle, cancel });
  useLayoutEffect(() => { current.current = { toggle, cancel }; });
  useEffect(() => {
    if (!enabled) return;
    const detach = listenForTalk(client, () => current.current.toggle());
    const stop = () => current.current.cancel();
    const hidden = () => { if (document.hidden) stop(); };
    const unsubscribe = syncConfig.subscribe(stop);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", stop);
    return () => {
      detach(); unsubscribe();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [client, enabled]);
  useEffect(() => {
    if (!active && !problem) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      current.current.cancel();
    };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [active, problem]);
  const label = capture.recording ? "Send voice message" : active ? "Stop voice playback" : capture.active ? "Cancel microphone" : "Talk to the main agent";
  const key = keyLabel("Space", true);
  const shape = capture.recording || phase === "speaking" ? "calendar" : phase === "thinking" ? "think" : "home";
  return {
    active: capture.state !== "idle" || active,
    capturing: capture.active || capture.state === "explain",
    button: enabled ? <span className="dictation-trigger"
      onClickCapture={e => { if (e.detail > 1) e.stopPropagation(); }}
      onKeyDownCapture={e => { if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault(); }}>
      <BasedIconButton label={label} testID="agent-talk" keys="Mod+Shift+Space" tooltip={label + " · " + key}
        disabled={!!dictating || capture.state === "stopping" || capture.state === "explain"} pressed={active || capture.active}
        icon={<BasedAgentMark shape={shape} working={active || capture.recording} beat={answer} />} onClick={toggle} />
    </span> : null,
    status: enabled && <>
      {capture.status}
      {(active || problem) && <div className="thread-actions">
        <span className="t-desc" role="status">{problem || (phase === "speaking" ? "Speaking…" : "Waiting for a reply…")}</span>
        <BasedButton label={active ? "Stop playback" : "Dismiss"} variant="ghost" keys="Escape" onClick={cancel} />
      </div>}
    </>,
  };
}
