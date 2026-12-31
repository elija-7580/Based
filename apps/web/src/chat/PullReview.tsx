// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState } from "react";
import { BasedButton, BasedField } from "@based/ui/astryx";
import type { SyncConfig } from "../worker/protocol.js";
import { workspaceAPI } from "../home/BackgroundWork.js";

interface Pull { repository: string; number: number; target: string; base: string; head: string; title: string; checks: string }
interface Preview { rows: Pull[]; checker: boolean }
const labels = {
  passed: "Checks passed", failed: "Checks failed", unchecked: "Not checked. Verify local commits and the project checker.",
  conflict: "Conflict", stale: "Out of date. Refresh the commits.", aborted: "Canceled",
};
interface Result { status: keyof typeof labels; inputs: Pull[]; tree?: string; conflictingPull?: number; files?: string[] }

const path = "/coding/pull-combination";
const signature = (rows: Pull[]) => JSON.stringify(rows.map(r => [r.repository, r.number, r.target, r.base, r.head]));

export function PullReview({ server, projectID }: { server: SyncConfig; projectID: string }) {
  const [open, show] = useState(false);
  const [repo, setRepo] = useState("");
  const [list, setList] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const feedback = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (result && result.status !== "stale") feedback.current?.scrollIntoView?.({ block: "nearest" }); }, [result]);
  const active = useRef<AbortController | null>(null);
  const repository = repo.trim().toLowerCase();
  const numbers = list.trim().split(/[\s,]+/).map(n => /^#?[1-9]\d{0,8}$/.test(n) ? Number(n.replace("#", "")) : 0);
  const valid = /^[\w.-]+\/[\w.-]+$/.test(repository) && numbers.every(Boolean) && numbers.length >= 2 && numbers.length <= 16 && new Set(numbers).size === numbers.length;

  function cancel() {
    active.current?.abort();
    active.current = null;
    setBusy("");
  }
  function invalidate() {
    cancel();
    setMessage("");
    setPreview(undefined);
    setResult(old => old && { ...old, status: "stale" });
  }
  useEffect(() => () => active.current?.abort(), []);
  // Revalidate the snapshot on focus and while a verdict is visible. Never rerun checks automatically.
  useEffect(() => {
    if (!result || result.status === "stale" || !open || !preview || busy) return;
    const controller = new AbortController();
    const verify = async () => {
      if (document.hidden) return;
      const fresh = await workspaceAPI<Preview>(server, path, { projectID, repository, numbers: preview.rows.map(r => r.number) },
        AbortSignal.any([controller.signal, AbortSignal.timeout(25000)])).catch(() => undefined);
      if (controller.signal.aborted) return;
      if (!fresh?.rows || signature(fresh.rows) !== signature(result.inputs) || fresh.checker !== preview.checker) {
        setResult({ ...result, status: "stale" });
        setPreview(undefined);
      } else setPreview(fresh);
    };
    const timer = setInterval(verify, 60000);
    window.addEventListener("focus", verify);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("focus", verify); };
  }, [open, result, busy, preview, projectID, repository, server]);

  async function submit(run: boolean) {
    if (!valid || active.current || (run && !preview)) return;
    const controller = active.current = new AbortController();
    setBusy(run ? "Checking combination…" : "Loading commits…");
    setMessage("");
    if (run) setResult(undefined);
    try {
      const expected = run && preview ? preview.rows.map(({ repository, number, target, base, head }) => ({ repository, number, target, base, head })) : undefined;
      const data = await workspaceAPI<Result | Preview | { message: string }>(server, path, { projectID, repository, numbers, expected, checker: run ? preview?.checker : undefined }, controller.signal);
      if (controller.signal.aborted) return;
      if ("message" in data) { invalidate(); setMessage(data.message); }
      else if ("rows" in data) {
        setPreview(data);
        if (result && (signature(result.inputs) !== signature(data.rows) || preview?.checker !== data.checker)) setResult({ ...result, status: "stale" });
      } else {
        setResult(data);
        if (data.status === "stale") setPreview(undefined);
      }
    } catch {
      if (!controller.signal.aborted) { invalidate(); setMessage("Check the open pull requests, connected repository and allowed project folder."); }
    } finally { if (active.current === controller) cancel(); }
  }

  if (!open) return <BasedButton label="Check pull requests together" onClick={() => show(true)} />;
  const first = preview?.rows[0];
  return <>
    <BasedButton variant="ghost" label="Close pull request checks" onClick={() => { invalidate(); show(false); }} />
    <BasedField label="GitHub repository" placeholder="owner/repository" value={repo} onChange={v => { invalidate(); setRepo(v); }} />
    <BasedField label="Pull requests in merge order" placeholder="12, 17" value={list} hint="Enter 2–16 numbers for one target branch." onChange={v => { invalidate(); setList(v); }} />
    <BasedButton label={first ? "Refresh commits" : "Load commits"} disabled={!valid || !!busy} onClick={() => void submit(false)} />
    {result && <p ref={feedback} role="status" className="t-label">Combined · {labels[result.status]}
      {result.conflictingPull && result.status === "conflict" ? " at #" + result.conflictingPull + " · " + result.files?.join(", ") : ""}
      {result.tree && result.status !== "stale" ? " · Tree " + result.tree : ""}</p>}
    {first && preview && <>
      <p className="t-desc">Base · {first.target} · {first.base}</p>
      {preview.rows.map((r, i) => <p key={r.number} className="t-desc">{i + 1}. #{r.number} {r.title} · CI {r.checks} · {r.head}</p>)}
      <p className="t-desc">{preview.checker ? "Run the approved project checker in a temporary copy." : "Conflicts only. No project checker configured."} No changes will be published.</p>
      <BasedButton variant="primary" label="Check combination" disabled={!!busy} onClick={() => void submit(true)} />
    </>}
    {busy && <><p role="status">{busy}</p><BasedButton label="Cancel" onClick={() => { invalidate(); setMessage("Canceled"); }} /></>}
    {message && <p role="alert">{message}</p>}
  </>;
}
