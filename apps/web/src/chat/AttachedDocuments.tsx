// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import { BasedLinkRow } from "@based/ui/astryx";
import { DOCUMENT_MARK } from "@based/brain";
import { Icon } from "../icons.js";

type FileText = { name: string; text: string };

// Only collapse the exact attachment format. Never interpret file contents
// as mentions, review requests or Markdown in the transcript.
export function attachedDocuments(text: string) {
  const [caption, ...parts] = text.split(DOCUMENT_MARK);
  if (!parts.length) return;
  const files: FileText[] = [];
  for (const part of parts) {
    try {
      const data = JSON.parse(part);
      if (typeof data?.name !== "string" || !data.name || typeof data.text !== "string" || Object.keys(data).length !== 2) return;
      files.push(data);
    } catch { return; }
  }
  return { caption: caption!, files };
}

export function AttachedDocuments({ files }: { files: readonly FileText[] }) {
  return files.map((file, i) => <AttachedDocument key={i} file={file} />);
}

function AttachedDocument({ file }: { file: FileText }) {
  const [expanded, setExpanded] = useState(false);
  return <div className="chat-step">
    <BasedLinkRow label={file.name} expanded={expanded} icon={<Icon name={expanded ? "down" : "attach"} size={16} />}
      onClick={() => setExpanded(!expanded)} />
    {expanded && <pre className="chat-step-output t-desc">{file.text}</pre>}
  </div>;
}
