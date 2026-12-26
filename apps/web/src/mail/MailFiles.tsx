// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useRef, useState } from "react";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { fileSize } from "./body.js";
import { fileIcon } from "./fileIcon.js";
import { attachmentProblem } from "./attachments.js";

export function MailFiles({ files, disabled, onChange }: {
  files: readonly File[]; disabled: boolean; onChange: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string>();
  function pick(next: File[]) {
    if (disabled) return;
    const issue = attachmentProblem(next);
    setProblem(issue);
    if (!issue) onChange(next);
  }
  return <div className="mail-compose-files">
    <input hidden multiple type="file" ref={input} disabled={disabled} aria-label="Choose attachments" onChange={event => {
      if (event.target.files?.length) pick([...files, ...event.target.files]);
      event.target.value = "";
    }} />
    <div className="mail-file">
      <BasedButton label="Attach files" variant="ghost" disabled={disabled} icon={<Icon name="attach" size={16} />} onClick={() => input.current?.click()} />
      <span className="t-meta">{files.length ? fileSize(files.reduce((n, f) => n + f.size, 0)) + " of 15 MiB" : "Up to 15 MiB"}</span>
    </div>
    {files.map((file, i) => <div key={i} className="mail-file">
      <Icon name={fileIcon(file.name, file.type)} size={16} />
      <span title={file.name} dir="auto">{file.name}</span><span className="t-meta">{fileSize(file.size)}</span>
      <BasedIconButton label={"Remove " + file.name} tooltip="Remove attachment" disabled={disabled} icon={<Icon name="close" />}
        onClick={() => pick(files.filter((_, index) => index !== i))} />
    </div>)}
    {problem && <p role="alert" className="mail-form-alert">{problem} No new files were added.</p>}
  </div>;
}
