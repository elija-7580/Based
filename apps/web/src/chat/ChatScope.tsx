// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { AgentSnapshot } from "@based/brain";
import { BasedPicker } from "@based/ui/astryx";
import { requestContext } from "./requestContext.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import type { History } from "../shell/router.js";
import light from "../../../../docs/design/logo/based-still.svg?url";
import dark from "../../../../docs/design/logo/based-still-on-dark.svg?url";

export function ChatMark() {
  return <span className="chat-mark"><img src={light} alt="" /><img src={dark} alt="" /></span>;
}

export function ChatScope({ snap, history, projectID = "", onChoose }: {
  snap: AgentSnapshot | undefined; history: History; projectID?: string; onChoose?: ((id: string) => void) | undefined;
}) {
  const projects = snap?.projects.filter((p) => p.data.status === "active" || p.id === projectID) ?? [];
  const phone = useIsPhone();
  if (!projects.length && !projectID) return !phone && snap ? <span className="t-meta request-context">General chat</span> : null;
  const missing = projectID && !projects.some((p) => p.id === projectID);
  return <BasedPicker label="Context" testID="chat-scope" value={projectID} defaultValue=""
    options={[
      { id: "", label: "General chat", description: "Ask questions and work with pages" },
      ...projects.map((p) => ({ id: p.id, label: p.name, description: p.data.status === "active" ? ((snap && requestContext(snap, p.id)?.name) || "Unavailable agent") + " · Project requests" : "Project history" })),
      ...(missing ? [{ id: projectID, label: snap ? "Unavailable" : "Loading…" }] : []),
    ]}
    onChange={onChoose ?? ((id) => history.navigate(id ? { name: "chat", projectID: id } : { name: "chat" }))} />;
}
