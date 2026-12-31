// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { taskSourceLink, type TaskPriority, type TaskSource } from "@based/brain/home";
import { dateText, markdownPlain, objectLink } from "@based/core";
import { BasedLinkRow } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { openWeb } from "../customers/openWeb.js";
import { Icon } from "../icons.js";
import { pushOpenLinks } from "../shell/openLinks.js";

const names = { mail: "Mail", chat: "Chat", github: "GitHub", notion: "Notion", page: "Page", call: "Meeting", run: "Run" };

/** Source links are read on demand. A stale mail reference must never open an unrelated account. */
export function TaskContext({ priority }: { priority: TaskPriority }) {
  const [unavailable, setUnavailable] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const open = async (source: TaskSource) => {
    const serial = ++request.current;
    setUnavailable(false);
    if (source.kind === "github") return openWeb(taskSourceLink(source));
    if (source.kind !== "mail") return pushOpenLinks([taskSourceLink(source)]);
    try {
      const { mailStore } = await import("../mail/store.js");
      const id = await mailStore().resolveSource(source.id);
      if (request.current === serial) pushOpenLinks([objectLink({ type: "mail", id })]);
    } catch { if (request.current === serial) setUnavailable(true); }
  };
  return <section aria-label="Task context">
    <p className="t-desc">{markdownPlain(priority.reason)} · {markdownPlain(priority.next)}</p>
    {priority.sources.map(source => <BasedLinkRow key={source.kind + ":" + source.id}
      icon={<Icon name={source.kind === "mail" || source.kind === "chat" ? source.kind : "link"} size={16} />}
      label={source.kind === "github" ? source.id : names[source.kind]}
      snippet={source.label} meta={dateText(source.atMs, { day: "numeric", month: "short", year: "numeric" })}
      onClick={() => void open(source)} />)}
    {unavailable && <p className="t-desc" role="status">Couldn’t open this conversation in its original mail account.</p>}
  </section>;
}
