// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { installHint, webApp } from "../../shell/webApp.js";
import { Group, Row, Value } from "./parts.js";

const labels = {
  ready: "Ready", installing: "Preparing…", waiting: "Update ready", unavailable: "Online only", insecure: "HTTPS needed",
};
const hints = {
  ready: undefined,
  installing: "Keep this tab online until it is done.",
  waiting: "Close all Based windows. The next launch uses the new version.",
  unavailable: "Reconnect and reload. If it keeps failing, check free storage.",
  insecure: "Open Based over HTTPS to install it.",
};

export function WebAppSection() {
  const { shell, installed, prompt } = useSyncExternalStore(webApp.subscribe, webApp.get);
  const standalone = globalThis.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
  return <Group>
    <Row label="Offline access" hint={hints[shell]}><Value testID="web-app-status">{labels[shell]}</Value></Row>
    {!standalone && !installed && shell !== "insecure" ? (
      <Row label="Install Based" hint={installHint(navigator.userAgent, navigator.maxTouchPoints)}>
        {prompt ? <BasedButton label="Install" onClick={() => void webApp.install()} /> : null}
      </Row>
    ) : null}
  </Group>;
}
