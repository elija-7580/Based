// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton, BasedInlineStatus } from "@based/ui/astryx";
import { useEffect, useSyncExternalStore } from "react";
import { aiConfig, type AiConfig } from "../chat/aiConfig.js";

const messages = {
  chat: "Draft now. Connect a model to send.",
  summary: "No summary yet. Connect a model to summarize the transcript.",
  team: "No model connected. Assigned tasks will wait.",
  assignment: "No model is set up yet. Based saves the task in Tasks until an agent can run it.",
  request: "No model set up: tasks are saved and wait.",
  suggestion: "This run will wait for a model.",
  // The task header or the adjacent planner control already explains the current state.
  planner: "",
  task: "",
};

type NoticeProps = {
  context: keyof typeof messages;
  onSetup: () => void;
  testID?: string;
};

export function ModelNotice({ context, onSetup, testID }: NoticeProps) {
  return (
    <BasedInlineStatus testID={testID} message={messages[context]}
      {...(context === "chat" ? { title: "No model set up" } : {})}
      action={<BasedButton label="Set up a model" variant="ghost" onClick={onSetup} />} />
  );
}

// A scripted runtime can serve a request even without a configured provider.
export function ModelState({ ready, config = aiConfig(), ...notice }: NoticeProps & { ready?: boolean; config?: AiConfig }) {
  const { loaded } = useSyncExternalStore(config.subscribe, config.getState);
  useEffect(() => {
    if (!loaded && !ready && !config.getState().loaded) void config.load();
  }, [config, loaded, ready]);
  if (ready || !loaded || config.activeModel()) return null;
  return <ModelNotice {...notice} />;
}
