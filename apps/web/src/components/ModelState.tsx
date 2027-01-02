// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton, BasedInlineStatus } from "@based/ui/astryx";
import { useEffect } from "react";
import { useModel } from "../ai/model.js";
import { aiConfig, type AiConfig } from "../chat/aiConfig.js";

const settings = { name: "settings", page: "agents" } as const, sync = { name: "settings", page: "sync" } as const;
export type ModelSetup = (target: typeof settings | typeof sync) => void;

const messages = {
  chat: "Draft now. Connect a model to send.",
  summary: "No summary yet. Connect a model to summarize the transcript.",
  team: "No model connected.",
  assignment: "No model is set up yet. Tasks are saved.",
  feed: "Connect a model to get agent suggestions.",
  suggestion: "This run needs a model and may fail without one.",
  // The task header says it once a request waits, the field itself offers the setup.
  planner: "",
  project: "",
  task: "",
};

type NoticeProps = {
  context: keyof typeof messages;
  onSetup: ModelSetup;
  testID?: string;
};

/** No model anywhere: nothing on this device, no server that could answer, and nothing still being checked. */
export function useModelMissing(config: AiConfig = aiConfig()) {
  const model = useModel(config);
  return config.getState().loaded && !model.ready && !model.checking && config.serverModel() === undefined;
}

/** `failed`: a run failed for want of a model (`failedWithoutModel`). While there is still none, a retry fails again and the setup comes first. */
export function useStillNoModel(failed: boolean, config: AiConfig = aiConfig()) {
  const missing = useModelMissing(config);
  const { loaded } = config.getState();
  useEffect(() => { if (failed && !loaded) void config.load(); }, [config, failed, loaded]);
  return failed && missing;
}

/** Stands where the model is chosen as long as there is none to choose. */
export function ModelSetupButton({ onSetup }: { onSetup: () => void }) {
  return <BasedButton label="Set up a model" variant="ghost" testID="model-setup" onClick={onSetup} />;
}

export function ModelNotice({ context, onSetup, testID }: NoticeProps) {
  return (
    <BasedInlineStatus testID={testID} message={messages[context]}
      {...(context === "chat" ? { title: "No model set up" } : {})}
      action={<BasedButton label="Set up a model" variant="ghost" onClick={() => onSetup(settings)} />} />
  );
}

// A scripted runtime can serve a request even without a configured provider.
// `inField`: the message field already carries the setup button, so only real problems are reported here.
export function ModelState({ ready, inField = false, config = aiConfig(), ...notice }: NoticeProps & { ready?: boolean; inField?: boolean; config?: AiConfig }) {
  const model = useModel(config);
  const { loaded } = config.getState();
  useEffect(() => {
    if (!loaded && !ready && !config.getState().loaded) void config.load();
  }, [config, loaded, ready]);
  if (ready || !loaded || model.checking) return null;
  if (notice.context === "chat" && !model.ready && config.serverModel() !== undefined) {
    const offline = !config.serverReachable() && !config.needsDeviceModel();
    return <BasedInlineStatus message={offline ? "Server unavailable. Your draft is saved." : "Model unavailable. Check your connection or sign-in."}
      action={<BasedButton label={offline ? "Sync & server…" : "Check model settings"} variant="ghost" onClick={() => notice.onSetup(offline ? sync : settings)} />} />;
  }
  if (notice.context === "assignment" && !model.ready && config.serverModel() !== undefined) {
    return <BasedInlineStatus testID={notice.testID} message="Server model unavailable. You can still save tasks."
      action={<BasedButton label="Check model settings" variant="ghost" onClick={() => notice.onSetup(settings)} />} />;
  }
  if (config.serverModel() !== undefined) {
    return model.ready ? null : <BasedInlineStatus testID={notice.testID} message={model.fix} action={null} />;
  }
  if (model.ready) {
    if (ready === undefined) return null;
    return <BasedInlineStatus testID={notice.testID} message="The selected model is unavailable here."
      action={<BasedButton label="Check model settings" variant="ghost" onClick={() => notice.onSetup(settings)} />} />;
  }
  return inField ? null : <ModelNotice {...notice} />;
}
