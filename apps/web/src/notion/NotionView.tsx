// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { notionUUID, objectLink, parseMarkdown, type MdRun } from "@based/core";
import { NotionConflict, notionDrafts, notionLink, type LiveNotion, type NotionChange, type NotionPage } from "@based/brain/mcp";
import { BasedField, BasedButton, BasedTextArea } from "@based/ui/astryx";
import { ObjectPicker } from "../components/ObjectPicker.js";
import { openExternal } from "../desktop.js";
import { copyText } from "../shell/copyText.js";
import { sharedAccounts } from "../connections/shared.js";
import { mcpRuntime } from "../chat/mcp.js";
import type { ConnectionsScreenProps } from "../connections/ConnectionsScreen.js";
import { liveNotion } from "./runtime.js";
import "./notion.css";

const message = (e:unknown) => e instanceof Error ? e.message : "Notion is unavailable.";
const show = (x:unknown) => typeof x === "string" ? x : JSON.stringify(x);
function format(r:MdRun) {
  let text:ReactNode=r.text;
  if (r.bold) text=<strong>{text}</strong>;
  if (r.italic) text=<em>{text}</em>;
  if (r.code) text=<code>{text}</code>;
  if (r.strike) text=<s>{text}</s>;
  if (r.mark) text=<mark>{text}</mark>;
  if (r.link && /^https:\/\//.test(r.link)) text=<a href={r.link} target="_blank" rel="noopener noreferrer">{text}</a>;
  return text;
}

function Document({content}:{content:string}) {
  return <article>{parseMarkdown(content).map((b,i)=>{
    const text = "runs" in b ? b.runs.map((r,j)=><span key={j}>{format(r)}</span>) : null;
    switch(b.type) {
      case "h": { const Heading = (["h2","h3","h4"] as const)[b.level-1]!; return <Heading key={i}>{text}</Heading>; }
      case "code": return <pre key={i}>{b.text}</pre>;
      case "quote": return <blockquote key={i}>{text}</blockquote>;
      case "hr": return <hr key={i}/>;
      case "li": return <div key={i}>{"　".repeat(b.depth)}{b.checked===undefined?b.marker:b.checked?"☑":"☐"} {text}</div>;
      case "blank": return <br key={i}/>;
      case "p": return <p key={i}>{text}</p>;
    }
  })}</article>;
}

type Visit = (id:string)=>void;
function Table({api,page,visit}:{api:LiveNotion;page:NotionPage;visit:Visit}) {
  const [cursor,go]=useState<string>();
  const [error,fail]=useState("");
  const [data,set]=useState<Awaited<ReturnType<LiveNotion["rows"]>>>();
  useEffect(()=>{
    const c = new AbortController();
    set(undefined);
    void api.rows(page,cursor,c.signal).then(set,e=>{if(!c.signal.aborted)fail(message(e));});
    return ()=>c.abort();
  },[page,api,cursor]);
  if(error) return <p role="status">{error}</p>;
  if(!data) return <p>Loading rows…</p>;
  const columns=[...new Set(data.rows.flatMap(row=>Object.keys(row).filter(k=>k!=="url"&&k!=="id")))];
  return <div className="notion-table"><table><thead><tr><th>Page</th>{columns.map(k=><th key={k}>{k}</th>)}</tr></thead>
    <tbody>{data.rows.map((row,i)=>{
      const id=notionUUID(String(row.id))??notionLink(String(row.url));
      return <tr key={i}><td>{id?<BasedButton label="Open row" onClick={()=>visit(id)}/>:"Unavailable"}</td>
        {columns.map(k=><td key={k}>{show(row[k])}</td>)}</tr>;
    })}</tbody></table>
    {cursor?<BasedButton label="First rows" onClick={()=>go(undefined)}/>:null}
    {data.next?<BasedButton label="Next rows" onClick={()=>go(data.next)}/>:null}</div>;
}

type Proposal=import("@based/brain/mcp").NotionProposal;
function Edit({api,page,reload,remote,claim}:{api:LiveNotion;page:NotionPage;reload:()=>void;remote:Proposal[];claim:(p:Proposal)=>Promise<void>}) {
  const [draft,set]=useState<NotionChange>();
  const [review,check]=useState<ReturnType<LiveNotion["review"]>>();
  const [conflict,changed]=useState<NotionPage>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  const queue=notionDrafts(api.conn);
  const edit=(change:NotionChange)=>{set(change);fail("");changed(undefined);check(undefined);};
  const approve=async (yes:boolean)=>{
    if(!review || busy)return;
    wait(true);
    try { await review.commit(yes); set(undefined); if(yes)reload(); }
    catch(e){ fail(message(e)); if(e instanceof NotionConflict)changed(e.current); }
    finally {wait(false);check(undefined);}
  };
  const old=draft?.kind==="property"? page.properties[draft.key]:draft?.kind==="text"?draft.before:undefined;
  return <section aria-label="Notion changes">
    {!draft?<div className="notion-actions">
      {!page.database && api.has("update-page")?<BasedButton label="Replace text" onClick={()=>edit({kind:"text",before:"",after:""})}/>:null}
      {api.has("create-pages")?<BasedButton label={page.database?"New row":"New subpage"} onClick={()=>edit({kind:"create",title:"",content:""})}/>:null}
      {remote.map(p=>p.id===page.id?<BasedButton key={p.key} label="Review server agent proposal" onClick={()=>void claim(p).then(()=>edit(p.change),e=>fail(message(e)))}/>:null)}
      {queue.map((proposal,i)=>proposal.id===page.id?<BasedButton key={i} label="Review agent proposal" onClick={()=>{queue.splice(i,1); edit(proposal.change);}}/>:null)}
    </div>:<div className="notion-form">
      <strong>{review?"Confirm in Notion":"Proposed change"} · {page.title}</strong><code>{page.id}</code>
      {review?<div>{old!==undefined?<><p>Current {draft.kind==="property"?draft.key:"text"}</p><pre>{show(old)}</pre></>:null}
        <p>{draft.kind==="create"?"Create here":"Replace with"}</p>
        <pre>{review.change.kind==="property"?show(review.change.value):review.change.kind==="text"?review.change.after:JSON.stringify({title:review.change.title,content:review.change.content},null,2)}</pre>
        <div className="notion-actions">
          <BasedButton label="Refuse" disabled={busy} onClick={()=>void approve(false)}/>
          <BasedButton label="Approve change" variant="primary" busy={busy} onClick={()=>void approve(true)}/>
        </div></div>:
        <>{draft.kind==="text"?<>
          <BasedTextArea label="Exact text" value={draft.before} onChange={before=>set({...draft,before})}/>
          <BasedTextArea label="New text" value={draft.after} onChange={after=>set({...draft,after})}/></>:draft.kind==="property"?
          <BasedField label={"New "+draft.key} value={String(draft.value)} onChange={value=>set({...draft,value})}/>:
          <><BasedField label="Title" value={draft.title} onChange={title=>set({...draft,title})}/>
            <BasedTextArea label="Content" value={draft.content} onChange={content=>set({...draft,content})}/></>}
        <div className="notion-actions"><BasedButton label="Review change" disabled={!!conflict} onClick={()=>{try{check(api.review(page,draft));fail("");}catch(e){fail(message(e));}}}/>
          <BasedButton label="Cancel" onClick={()=>{set(undefined);fail("");changed(undefined);}}/></div></>}
    </div>}
    {error?<p role="alert">{error}</p>:null}
    {conflict?<><h3>Current version in Notion</h3><pre>{JSON.stringify(conflict.properties,null,2)}</pre><Document content={conflict.content}/><p>Original version below. Copy your draft before reloading.</p></>:null}
    <dl>{Object.entries(page.properties).map(([key,v])=><div key={key}><dt>{key}</dt><dd>{show(v)}{" "}
      {!draft && api.has("update-page") && !page.database && page.editable.includes(key) && (typeof v==="string" || typeof v==="number") && !/^(url|id|date:|formula:)/i.test(key)?
        <BasedButton label={"Edit "+key} variant="ghost" onClick={()=>edit({kind:"property",key,value:v})}/>:null}</dd></div>)}</dl>
  </section>;
}

export function NotionView({client,navigate,id}:ConnectionsScreenProps & {id:string}) {
  const rt=mcpRuntime(client);
  useSyncExternalStore(rt.subscribe,rt.getState);
  const api=liveNotion(rt);
  const visit=(key:string)=>navigate?navigate({name:"connections",setup:`notion/${key}`}):location.hash="notion/"+key;
  const [rev,refresh]=useState(0);
  const [query,search]=useState("");
  const [hits,found]=useState<Awaited<ReturnType<LiveNotion["search"]>>>([]);
  const [page,showPage]=useState<NotionPage>();
  const [error,fail]=useState("");
  const [identity,identify]=useState("");
  const [copied,copy]=useState(false);
  const [picking,pick]=useState(false);
  const [linked,link]=useState("");
  const [remote,proposals]=useState<Proposal[]>([]);
  const conn=rt.getState().connections.find(c=>c.data.catalogID==="notion"&&c.data.enabled);
  const shared=conn && sharedAccounts().find(conn)?.id;
  const claim=async(p:Proposal)=>{
    if(!shared)throw new Error("Reconnect first.");
    proposals(await sharedAccounts().notionProposals(shared,p.key));
  };
  useEffect(()=>{
    let active=true;
    proposals([]);
    if(api && shared)void sharedAccounts().notionProposals(shared).then(rows=>{if(active)proposals(rows);},()=>{});
    return ()=>{active=false;};
  },[api,shared,rev]);
  useEffect(()=>{
    if(!api)return;
    let active=true;
    if(api.has("get-self")||api.has("get-users"))void api.identity().then(x=>{if(active)identify([x.workspace,x.account].filter(Boolean).join(" · "));},()=>{});
    return ()=>{active=false;};
  },[api]);
  useEffect(()=>{
    const c=new AbortController();
    showPage(undefined);fail("");found([]);copy(false);pick(false);link("");
    if(!api)return;
    const run=async()=>{
      try{
        if(id==="browse") found(await api.search(query,c.signal));
        else showPage(await api.fetch(id,c.signal));
      }catch(e){if(!c.signal.aborted)fail(message(e));}
    };
    const timer=setTimeout(()=>void run(),id==="browse"?300:0);
    return ()=>{clearTimeout(timer);c.abort();};
  },[api,id,rev,query]);
  return <div className="content"><div className="column notion-live" data-testid="notion-live">
    <div className="notion-actions"><BasedButton label="Connections" onClick={()=>{if(navigate)navigate({name:"connections"});else location.hash="connections";}}/>
      {id!=="browse"?<><BasedButton label="Find in Notion" onClick={()=>visit("browse")}/>
      <BasedButton label="Open in Notion" onClick={()=>void openExternal("https://www.notion.so/"+id.replaceAll("-",""))}/></>:null}
      <BasedButton label="Reload" onClick={()=>refresh(rev+1)}/></div>
    {!api?<p role="status">No access to Notion. Reconnect in Connections.</p>:<>
      <p className="t-desc">Notion · {identity || "Account and workspace not reported"} · {["search","fetch","query-data-sources","update-page","create-pages"].filter(t=>api.has(t)).join(", ")} · Changes always need your approval</p>
      {error?<p role="alert">{error}</p>:null}
      {id==="browse"?<><h1>Notion</h1><BasedField label="Find a page or database" value={query} onChange={search} placeholder="Title or Notion link"/>
        <p className="t-desc">In Quick Find, type <strong>notion: garden</strong> or paste a Notion link. To mention a page, type <strong>@notion: garden</strong>. Other searches stay out of Notion.</p>
        {[...remote,...notionDrafts(api.conn)].map((d,i)=><div key={i}><BasedButton label={"Agent proposal · "+d.id} onClick={()=>visit(d.id)}/></div>)}
        {hits.map(h=><div key={h.id}><BasedButton label={[h.icon,h.title,h.database?"· Database":"· Page"].join(" ")} onClick={()=>visit(h.id)}/></div>)}</>:page?
        <><h1>{page.icon} {page.title}</h1>
          <p className="t-desc">Live in Notion · Loaded {new Date(page.loaded).toLocaleString()}</p>
          <div className="notion-actions"><BasedButton label={copied?"Copied":"Copy Based link"} onClick={()=>void copyText(objectLink({type:"notion",id})).then(ok=>ok?copy(true):fail("Could not copy link."))}/>
          <BasedButton label="Embed preview" onClick={()=>pick(true)}/>
          {picking && <ObjectPicker client={client} types={["page","task","project"]} title="Embed preview in Based" subtitle={page.title}
            action="Embed" testID="notion-embed" onClose={()=>pick(false)} onPick={async target=>{
              pick(false);
              const result = await client.linkObjects(target.id,"notion:"+page.id).catch(()=>undefined);
              if (!result?.ok) return fail("Could not link that page, task or project.");
              link(target.title);
              window.dispatchEvent(new Event("based:relations-changed"));
            }}/>}
          {linked && <span role="status">Linked to {linked}</span>}
          {client.getState().outline?.nodes[id] && navigate?<BasedButton label="Open imported Based copy" onClick={()=>navigate({name:"page",id})}/>:null}</div>
          <Edit remote={remote} claim={claim} key={page.loaded} page={page} api={api} reload={()=>refresh(rev+1)}/>
          {page.unsupported.length?<p>Open in Notion to see {page.unsupported.join(", ")}.</p>:null}
          {page.database?<Table api={api} page={page} visit={visit}/>:<Document content={page.content}/>}
        </>:!error?<p role="status">Loading Notion…</p>:null}
    </>}
  </div></div>;
}
