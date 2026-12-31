// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { syncConfig } from "../shell/storage.js";

type Anchor = { text: string; start: number; end: number };
type Recorder = { stop(): void; abort(): void };
type Result = (anchor: Anchor, words: string, error?: string) => void;
export type DictationReceiver = { current: Result | undefined; recipient: string | undefined };
type Events = { preview(text: string, stream?: MediaStream): void; transcribing(): void; finish(words: string, error?: string): void; valid(): boolean };
type Progress = { phase: "active" | "stopping"; message: string; since?: number; stream?: MediaStream };
type Run = { recorder?: Recorder; unsubscribe(): void; valid(): boolean };

const drafts = new WeakMap<object, Map<string, DraftDictation>>();

/** Only simultaneous views of the same workspace, conversation and recipient can take over. */
export function draftDictation(client?: object, scope?: string, recipient?: string) {
  if (!client || !scope || !recipient) return new DraftDictation();
  let workspace = drafts.get(client);
  if (!workspace) drafts.set(client, workspace = new Map());
  // The text is mirrored by client and scope. Check every recipient before it can receive speech.
  let draft = workspace.get(scope);
  if (!draft) workspace.set(scope, draft = new DraftDictation());
  return draft;
}

class DraftDictation {
  private readonly receivers = new Set<DictationReceiver>();
  private readonly listeners = new Set<() => void>();
  private progress: Progress | undefined;
  private running: Run | undefined;

  snapshot = () => this.progress;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private publish(progress?: Progress) {
    this.progress = progress;
    for (const listener of this.listeners) listener();
  }
  attach(field: DictationReceiver, disabled: boolean) {
    if (disabled) {
      if (this.receivers.has(field)) this.cancel();
      return;
    }
    if (this.running && [...this.receivers].some(r => r.recipient !== field.recipient)) this.cancel();
    this.receivers.add(field);
  }
  detach(field: DictationReceiver, stillConnected: boolean) {
    this.receivers.delete(field);
    if (this.receivers.size) return;
    // Strict Mode replays effects on the same connected input. A real unmount stops immediately.
    if (stillConnected) queueMicrotask(() => { if (!this.receivers.size) this.cancel(); });
    else this.cancel();
  }
  cancel() {
    const run = this.running;
    if (!run) return;
    this.running = undefined;
    run.unsubscribe();
    run.recorder?.abort();
    this.publish();
  }
  stop() {
    if (this.progress?.phase !== "active") return;
    if (!this.running?.valid()) return this.cancel();
    this.publish({ phase: "stopping", message: "" });
    this.running?.recorder?.stop();
  }
  start(owner: DictationReceiver, anchor: Anchor, valid: () => boolean, capture: (events: Events) => Recorder) {
    if (this.running || !this.receivers.has(owner)) return;
    if ([...this.receivers].some(r => r.recipient !== owner.recipient)) {
      owner.current?.(anchor, "", "Recipient changed. Check the conversation before dictating.");
      return;
    }
    const run: Run = { valid, unsubscribe: syncConfig.subscribe(() => {
      if (this.running === run && !valid()) this.cancel();
    }) };
    this.running = run;
    this.publish({ phase: "active", message: "Starting microphone…" });
    const finish = (words: string, error?: string) => {
      if (this.running !== run) return;
      if (!this.receivers.size || !valid()) return this.cancel();
      this.running = undefined;
      run.unsubscribe();
      this.publish();
      // One insertion is enough. Composer already mirrors edits to all other views.
      const receiver = this.receivers.has(owner) && owner.current ? owner : [...this.receivers].find(r => r.current);
      receiver?.current?.(anchor, words, error);
    };
    try {
      run.recorder = capture({
        finish, valid,
        transcribing: () => {
          if (this.running === run) this.publish({ phase: "stopping", message: "Transcribing…" });
        },
        preview: (text, stream) => {
          if (this.running !== run || this.progress?.phase !== "active") return;
          this.publish({ phase: "active", message: text || "Listening…",
            since: this.progress.since ?? Date.now(), ...(stream ? { stream } : {}) });
        },
      });
    } catch { finish("", "This device could not start dictation."); }
  }
}
