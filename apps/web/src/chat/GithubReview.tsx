// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentText } from "../components/AgentText.js";
import { useRef, useEffect, useState } from "react";
import { BasedButton, BasedDialog, BasedField, BasedSwitcher } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { openExternal } from "../desktop.js";
import { copyText } from "../shell/copyText.js";
import { githubLink } from "./githubLink.js";
import "./githubReview.css";

type Link = NonNullable<ReturnType<typeof githubLink>>;
interface Summary {
  title: string; body: string | null; state: string; merged?: boolean; draft?: boolean;
  user: { login: string }; labels: { name: string }[]; additions?: number; deletions?: number;
  head?: { ref: string; sha: string }; base?: { ref: string }; changed_files?: number;
  requested_reviewers?: { login: string }[];
}
interface FileChange { filename: string; additions: number; deletions: number; patch?: string }
interface Check { name: string; conclusion: string | null; status: string }
interface Checks { runs: Check[]; total: number }
interface Comment { user: { login: string }; body: string; created_at: string }

async function load<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch("https://api.github.com/repos/" + path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), credentials: "omit", redirect: "error",
    referrerPolicy: "no-referrer", headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(response.status === 404 ? "This item is private or unavailable." :
    response.status === 403 || response.status === 429 ? "GitHub limited access. Try again later." : "GitHub could not load this item.");
  return response.json() as Promise<T>;
}

/** Alle Prüfungen eines Stands, höchstens drei Seiten; `total` sagt, wenn das nicht alle sind (Astra, E4-023). */
async function loadChecks(repo: string, sha: string, signal: AbortSignal): Promise<Checks> {
  const runs: Check[] = [];
  let total = 0;
  for (let page = 1; ; page++) {
    const data = await load<{ check_runs: Check[]; total_count?: number }>(`${repo}/commits/${sha}/check-runs?per_page=100${page > 1 ? "&page=" + page : ""}`, signal)
      .catch((e: unknown) => { if (page === 1) throw e; return undefined; });
    runs.push(...data?.check_runs ?? []);
    total = Math.max(runs.length, data?.total_count ?? total);
    if (!data?.check_runs.length || page === 3 || runs.length >= total) return { runs, total };
  }
}

function Review({ link }: { link: Link }) {
  const [tab, setTab] = useState("summary");
  const [item, setItem] = useState<Summary>();
  const [checks, setChecks] = useState<Checks | null>();
  const [files, setFiles] = useState<FileChange[] | null>();
  const [comments, setComments] = useState<Comment[] | null>();
  const [error, setError] = useState("");
  const route = link.repo + (link.pull ? "/pulls/" : "/issues/") + link.number;
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void load<Summary>(route, signal).then(result => {
      if (signal.aborted) return;
      setItem(result);
      void load<Comment[]>(link.repo + "/issues/" + link.number + "/comments?per_page=50", signal)
        .then(setComments).catch(() => setComments(null));
    }).catch((e: unknown) => {
      if (!signal.aborted) setError(e instanceof Error ? e.message : "Connection unavailable.");
    });
    return () => controller.abort();
  }, [route, link.repo, link.number]);
  const sha = item?.head?.sha;
  useEffect(() => {
    if (!sha || !/^[0-9a-f]{40}$/i.test(sha)) return;
    const controller = new AbortController();
    setChecks(undefined);
    loadChecks(link.repo, sha, controller.signal).then(found => { if (!controller.signal.aborted) setChecks(found); }, () => { if (!controller.signal.aborted) setChecks(null); });
    return () => controller.abort();
  }, [link.repo, sha]);
  useEffect(() => {
    if (tab !== "changes" || files !== undefined || !sha) return;
    const controller = new AbortController(), { signal } = controller;
    void load<FileChange[]>(route + "/files?per_page=100", signal).then(async found => {
      // Dateien, Summen und Prüfungen gehören zum selben Stand. Kam inzwischen ein Commit dazu, gilt der neue (Astra, E4-022).
      const now = await load<Summary>(route, signal);
      if (signal.aborted) return;
      if (now.head?.sha === sha) setFiles(found); else setItem(now);
    }).catch(() => { if (!signal.aborted) setFiles(null); });
    return () => controller.abort();
  }, [route, tab, files, sha]);
  if (error) return <p role="alert">{error}</p>;
  if (!item) return <p role="status">Loading from GitHub…</p>;
  const failed = checks?.runs.filter(c => c.conclusion && !["success", "neutral", "skipped"].includes(c.conclusion)) ?? [];
  const pending = checks?.runs.filter(c => c.status !== "completed").length ?? 0;
  const reviewers = item.requested_reviewers?.map(r => r.login).join(", "), labels = item.labels.map(l => l.name).join(" · ");
  const checked = checks === null ? "Checks unavailable" : !checks ? "Loading checks…" : !checks.runs.length ? "" :
    [failed.length ? failed.length + " unsuccessful" : "", pending ? pending + " pending" : "",
      checks.total > checks.runs.length ? `first ${checks.runs.length} of ${checks.total} checks` : checks.runs.length === 1 ? "1 check" : checks.runs.length + " checks"].filter(Boolean).join(" · ");
  return <article className="gh-review">
    {link.pull && <BasedSwitcher label="Pull request" value={tab} onChange={setTab} items={[
      { id: "summary", label: "Summary" }, { id: "changes", label: "Changes +" + item.additions + " −" + item.deletions },
    ]} />}
    <div className="gh-meta"><strong>{item.merged ? "Merged" : item.state === "closed" ? "Closed" : item.draft ? "Draft" : "Open"}</strong>
      <span>{item.user.login}</span>{item.head && <span>{item.head.ref} → {item.base?.ref}</span>}</div>
    <h3 className="t-heading">{item.title}</h3>
    {tab === "summary" ? <>
      <div className="gh-status">
        {link.pull && <>
          {reviewers && <div>Reviewers · {reviewers}</div>}
          {checked && <div className={failed.length ? "gh-minus" : ""}>{checked}</div>}
          {failed.map((c,i) => <div key={i} className="gh-minus">{c.name} · {c.conclusion}</div>)}
        </>}
        {labels && <div className="t-desc">{labels}</div>}
      </div>
      {item.body && <AgentText text={item.body} />}
      {comments?.length === 0 ? null : <strong>Comments</strong>}
      {comments === null ? "Comments unavailable" : !comments ? "Loading…" :
        comments.map((c,i) => <section key={i}><strong>{c.user.login}</strong> · {new Date(c.created_at).toLocaleDateString("en-US")}<AgentText text={c.body} /></section>)}
      {comments?.length === 50 && <span>Showing the first 50 comments.</span>}
    </> : files === null ? "File changes unavailable" : !files ? "Loading changes…" : <>
      {files.length !== item.changed_files && <span>{files.length} of {item.changed_files} files</span>}
      {files.map(f => <section key={f.filename}>
        <strong>{f.filename}</strong> <span className="gh-plus">+{f.additions}</span> <span className="gh-minus">−{f.deletions}</span>
        {f.patch ? <pre>{f.patch.split("\n").map((line,i) => <span key={i} className={line.startsWith("+") ? "gh-plus" : line.startsWith("-") ? "gh-minus" : ""}>{line}{"\n"}</span>)}</pre> : <p>Diff unavailable</p>}
      </section>)}
    </>}
  </article>;
}

/** `request`: ohne eigenen Knopf, jeder neue Wert öffnet den Dialog (Menü „More“ im Chat). */
export function GithubReview({ text, request }: { text: string; request?: number }) {
  const [open, setOpen] = useState(false);
  const [url, setURL] = useState("");
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const candidate = githubLink(text);
  const link = githubLink(url);
  const show = () => { setMessage(""); setURL(candidate?.url ?? ""); setOpen(true); };
  const latest = useRef(show);
  latest.current = show;
  useEffect(() => { if (request) latest.current(); }, [request]);
  if (!candidate && request === undefined) return null;
  return <>
    {request !== undefined ? null :
      <BasedButton icon={<Icon name="branch" size={16} />} label={candidate!.repo + " #" + candidate!.number} onClick={show} />}
    {open && <BasedDialog open onClose={() => setOpen(false)} width={720} title={link ? link.repo + " #" + link.number : "GitHub"} testID="github-review"
      actions={link && <>
        <BasedButton variant="ghost" label="Refresh" onClick={() => { setMessage(""); setRefresh(refresh + 1); }} />
        <BasedButton label="Copy link" onClick={() => void copyText(link.url).then(ok => setMessage(ok ? "Link copied" : "Could not copy link"))} />
        <BasedButton variant="primary" label="Open on GitHub" onClick={() => void openExternal(link.url).catch(() => setMessage("Could not open GitHub"))} />
      </>}>
      {link ? <Review key={link.url + refresh} link={link} /> :
        <LinkInput onOpen={setURL} />}
      {message && <span role="status">{message}</span>}
    </BasedDialog>}
  </>;
}

function LinkInput({ onOpen }: { onOpen: (url: string) => void }) {
  const [value, setValue] = useState("");
  const link = githubLink(value);
  const submit = () => { if (link) onOpen(link.url); };
  return <>
    <BasedField label="Public pull request or issue" autoFocus placeholder="https://github.com/owner/repo/pull/123" value={value} onChange={setValue} onEnter={submit} />
    <BasedButton label="Load from GitHub" variant="primary" disabled={!link} onClick={submit} />
  </>;
}
