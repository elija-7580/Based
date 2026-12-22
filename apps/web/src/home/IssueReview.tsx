// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import type { AgentSnapshot } from "@based/brain";
import { reviewGitHubTask } from "../brain/github.js";
import { syncConfig } from "../shell/storage.js";

type Preview = Awaited<ReturnType<typeof reviewGitHubTask>>;
type Task = AgentSnapshot["tasks"][number];

export function IssueReview({ task, writable, titled = true }: { task: Task; writable: boolean; /** false: der Name steht schon darüber; vor dem Schließen wird er trotzdem gezeigt. */ titled?: boolean }) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const link = task.data.githubIssue;
  const [result, setResult] = useState<{ server: typeof server; version: string; preview?: Preview; message?: string; state?: "closed" | "pending" }>();
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const version = JSON.stringify([task.id, link?.repo, link?.number, link?.updatedAt, link?.sequence, link?.state, link?.closeRequestedFor]);
  useEffect(() => {
    setBusy(false);
    setResult(undefined);
    return () => { serial.current++; };
  }, [server, version, writable]);
  if (!link) return null;
  const current = result?.server === server && result?.version === version ? result : undefined;
  const preview = current?.preview;
  const closed = link.state === "closed" || current?.state === "closed" || preview?.issue.state === "closed";
  const pending = !closed && (current?.state === "pending" || link.closeRequestedFor === link.updatedAt);
  async function act(confirm: boolean) {
    if (!server || !link || busy || syncConfig.get() !== server || !writable || pending || closed) return;
    const seq = ++serial.current;
    setBusy(true);
    const finish = (value: { preview?: Preview; message?: string; state?: "closed" | "pending" }) => {
      if (serial.current === seq && syncConfig.get() === server) setResult({ server, version, ...value });
    };
    try {
      if (!confirm) {
        const review = await reviewGitHubTask(server, task.id);
        if (review.issue.repo !== link.repo || review.issue.number !== link.number) throw Error();
        finish({ preview: review });
      } else if (preview?.issue.closeOnDone) {
        const reply = await preview.confirmCompletion();
        finish({ state: reply.state });
      }
    } catch {
      finish({ message: confirm ? "Could not confirm closure. Check GitHub and review the issue again." : "Check the server connection and review the issue again." });
    } finally {
      if (serial.current === seq) setBusy(false);
    }
  }
  return <section className="panel-box" aria-label="GitHub issue" style={{ overflowWrap: "anywhere" }}>
    {titled || preview ? <><strong>{link.repo} #{link.number}</strong>
    <span>{preview?.issue.title ?? link.title}</span></> : null}
    {closed || pending ? <span role="status">{closed ? "Closed on GitHub" : "Closure requested. Waiting for GitHub."}</span>
      : !server || !writable ? <span className="t-desc">Connect to your writable server to review this issue.</span>
      : preview ? preview.issue.closeOnDone ? <>
        <span className="t-desc">This marks the task done and closes the issue on GitHub.</span>
        <span className="task-actions">
          <BasedButton label="Cancel" disabled={busy} onClick={() => setResult(undefined)} />
          <BasedButton label="Close issue on GitHub" variant="danger" busy={busy} onClick={() => void act(true)} />
        </span>
      </> : <span className="t-desc">Closing issues is disabled for this repository.</span>
      : <>
        {current?.message && <span role="status">{current.message}</span>}
        <span className="task-actions"><BasedButton label="Review GitHub issue" busy={busy} onClick={() => void act(false)} /></span>
      </>}
  </section>;
}
