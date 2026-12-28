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
  team: "No model connected. Agents need a model to run.",
  assignment: "No model is set up yet. Tasks are saved. If a run fails, open it and choose Retry after setup.",
  request: "No model set up: tasks are saved and wait.",
  feed: "Connect a model to get agent suggestions.",
  suggestion: "This run needs a model and may fail without one.",
  planner: "New requests will wait.",
  // The task header and the project chat already describe the waiting state.
  project: "",
  task: "",
};

type NoticeProps = {
  context: keyof typeof messages;
  onSetup: ModelSetup;
  testID?: string;
};

export function ModelNotice({ context, onSetup, testID }: NoticeProps) {
  return (
    <BasedInlineStatus testID={testID} message={messages[context]}
      {...(context === "chat" ? { title: "No model set up" } : {})}
      action={<BasedButton label="Set up a model" variant="ghost" onClick={() => onSetup(settings)} />} />
  );
}

// A scripted runtime can serve a request even without a configured provider.
export function ModelState({ ready, config = aiConfig(), ...notice }: NoticeProps & { ready?: boolean; config?: AiConfig }) {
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
  return <ModelNotice {...notice} />;
}
