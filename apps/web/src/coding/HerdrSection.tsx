// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState,useEffect,useRef } from "react";
import { BasedButton,BasedCheck,BasedField,BasedPicker,BasedTextArea } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { runtimeRequest } from "./Accounts.js";
import { useCodingConnection } from "./connection.js";
import { composerDraft } from "../shell/composerDraft.js";
import { useKeptDraft } from "../shell/useKeptDraft.js";
type Agent={pane:string;terminal:string;name:string;state:string};
type Task={id:string;title:string};
type Result={projectFolder?:string;enabled?:boolean;agents?:Agent[];text?:string;pane?:string;terminal?:string;task?:string};

export function HerdrSection({client}:{client:StoreClient}){
  const {connection}=useCodingConnection();
  const [enabled,set]=useState<boolean>();
  const [agents,list]=useState<Agent[]>([]);
  const [pane,select]=useState("");
  const [output,show]=useState("");
  const [note,notify]=useState("");
  const [busy,wait]=useState(false);
  const [cwd,folder]=useState("");
  const [kind,pick]=useState("codex");
  const [worktree,isolate]=useState(false);
  const [query,find]=useState("");
  const [matches,results]=useState<Task[]>([]);
  const [task,choose]=useState<Task>();
  const [linked,link]=useState<Record<string,Task>>({});
  const current=agents.find(a=>a.terminal===pane);
  const target=pane?linked[pane]:undefined;
  // Je Terminal und je Aufgabe ein eigener Entwurf: sonst ginge der Auftrag für A an B (Astra, E2-003).
  const scope="herdr:"+JSON.stringify([connection?.url,pane||undefined,pane?undefined:task?.id]);
  const [text,write]=useKeptDraft(scope);
  const latest=useRef({scope,text,output});
  latest.current={scope,text,output};
  useEffect(()=>{
    let active=true;
    set(undefined);select("");list([]);show("");link({});
    if(connection)void runtimeRequest<Result>(connection,"herdr").then(r=>{if(active){
      folder(typeof r.projectFolder==="string" && r.projectFolder.startsWith("/") ? r.projectFolder : "");
      set(r.enabled);
    }},()=>{});
    return ()=>{active=false;};
  },[connection?.url,connection?.token]);
  useEffect(()=>{
    if(!enabled || !connection)return;
    let active=true;
    const refresh=async()=>{
      try{
        const r=await runtimeRequest<Result>(connection,"herdr",{action:"list"});
        if(active){list(r.agents??[]);if(pane && !r.agents?.some(a=>a.terminal===pane)){show("");select("");}}
      }catch(e){if(active){list([]);notify(String(e));}}
    };
    void refresh();
    const timer=setInterval(()=>{if(!document.hidden)void refresh();},5000);
    return ()=>{active=false;clearInterval(timer);};
  },[enabled,pane,connection?.url,connection?.token]);
  useEffect(()=>{
    if(!query.trim() || !enabled){results([]);return;}
    let active=true;
    const timer=setTimeout(()=>void client.agents<Task[]>({op:"searchTasks",q:query,limit:8}).then(r=>{if(active)results(r);},()=>{}),250);
    return ()=>{active=false;clearTimeout(timer);};
  },[client,enabled,query]);
  if(!connection || enabled===undefined)return null;
  const act=async(action:string,extra?:object)=>{
    if(busy)return;
    wait(true);notify("");
    const sent={scope,text};
    try{
      const data=await runtimeRequest<Result>(connection,"herdr",{action,pane:current?.pane,terminal:current?.terminal,...extra});
      if(action==="enable"){set(data.enabled);list([]);show("");select("");link({});}
      if(action==="read")show(data.text??"");
      if(action==="prompt"||action==="start"){
        notify("Prompt submitted. Check the result in Herdr.");
        // Nur die verschickte Fassung geht weg, nicht was seither dazukam (Astra, E2-004).
        if(latest.current.scope!==sent.scope)composerDraft(sent.scope).acknowledge(sent.text);
        else if(latest.current.text===sent.text)write("");
      }
      if(data.terminal && task && data.task===task.id){
        link({...linked,[data.terminal]:task});select(data.terminal);show("");choose(undefined);
      }
    }catch(e){notify(String(e));}finally{wait(false);}
  };
  return <section aria-label="Herdr">
    <BasedCheck label="Connect to Herdr" checked={enabled} disabled={busy} onChange={value=>void act("enable",{value})} description="Show agents in allowed folders on this server. Answer approvals directly in Herdr."/>
    {note?<p role="status">{note}</p>:null}
    {enabled?<><p className="t-desc">Herdr estimates activity from the screen. Idle and Done do not confirm success.</p>
      <ul className="group lines runtime-list">{agents.map(a=><li className="row" key={a.terminal}>
        <strong className="grow">{a.name} · {a.state}</strong>
        <BasedButton label="Select pane" disabled={busy} onClick={()=>{select(a.terminal);show("");choose(undefined);}}/>
      </li>)}</ul>
      {current?<><h3>{current.name} · {current.pane}</h3>
        <div className="ai-actions">
          <BasedButton label="Open in Herdr" disabled={busy} onClick={()=>void act("focus")}/>
          <BasedButton label="Recent output" disabled={busy} onClick={()=>void act("read")}/>
          <BasedButton label="Start for another task" onClick={()=>{select("");show("");}}/>
        </div>
        {output?<><BasedTextArea label="Recent terminal text" value={output} onChange={show}/>
          {target?<BasedButton label={"Add this text to "+target.title+" as a comment"} disabled={busy} onClick={()=>{
            wait(true);
            void client.agents({op:"taskComment",rowID:target.id,body:output}).then(()=>{if(latest.current.output===output)show("");notify("Comment saved. Task status unchanged.");},()=>notify("Check the task before retrying.")).finally(()=>wait(false));
          }}/>:null}</>:null}
      </>:<>
        <h3>Start for a Based task</h3>
        <BasedField label="Find a task for Herdr" value={query} onChange={v=>{find(v);choose(undefined);}}/>
        {matches.map(t=><BasedButton key={t.id} label={t.title} onClick={()=>{find("");choose(t);}}/>)}
        {task?<><strong>{task.title}</strong>
          <BasedField label="Project folder on the server" value={cwd} onChange={folder}/>
          <BasedPicker label="Herdr program" value={kind} onChange={pick} options={["codex","claude","gemini","opencode"].map(id=>({id,label:id}))}/>
          <BasedCheck label="Create a separate worktree in Herdr" checked={worktree} onChange={isolate}/></>:null}
      </>}
      {current && ["idle","done"].includes(current.state) || !current && task?<><BasedTextArea label="Prompt to send to Herdr" value={text} onChange={write}/>
        <BasedButton label={current?"Send prompt":"Start agent for task"} busy={busy} disabled={!text.trim()||(!current&&!cwd.trim())}
          onClick={()=>void (current?act("prompt",{text}):act("start",{kind,task:task?.id,cwd,text,worktree}))}/></>:null}
    </>:null}
  </section>;
}
