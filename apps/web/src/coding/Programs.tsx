// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import { BasedButton, BasedField, BasedPicker } from "@based/ui/astryx";
import { runtimeRequest } from "./Accounts.js";
import type { AiConfig } from "../chat/aiConfig.js";
import type { ProgramHost } from "../chat/cliPrograms.js";

type Entry={id:string;name:string;command:string;args:string[];installed?:boolean;enabled?:boolean};
type Data={available:Entry[];added:Entry[]};
export function mcpSetup(id:string){
  if(id==="claude-acp")return "claude mcp add --scope user based -- based mcp";
  if(id==="codex-acp")return "codex mcp add based -- based mcp";
  return JSON.stringify({mcpServers:{based:{command:"based",args:["mcp"]}}},null,2);
}
export function Programs({config}: {config: AiConfig}) {
  const hosts = config.programHosts();
  const [selected, select] = useState<string>();
  const current = hosts.find(host => host.source === selected) ?? hosts[0];
  if (!current) return null;
  return <section aria-label="Agent programs">
    {hosts.length > 1 && <BasedPicker label="Run on" value={current.source} onChange={select}
      options={hosts.map(h => ({ id: h.source, label: h.source === "local" ? "This Mac" : "Your server" }))} />}
    <ProgramList key={current.source + current.url} connection={current} />
  </section>;
}

function ProgramList({connection}: {connection: ProgramHost}) {
  const [data,set]=useState<Data>();
  const [query,filter]=useState("");
  const [name,rename]=useState("");
  const [command,configure]=useState("");
  const [msg,note]=useState("");
  const [busy,wait]=useState(false);

  const load=async(action?:string,program?:unknown)=>{
    wait(true);note("");
    try{
      set(await runtimeRequest<Data>(connection,"programs",action?{action,program}:undefined));
      if(action){await connection.runtime.refresh();note("Saved. Choose an enabled program in Chat or Coding.");}
    }catch{note("Check the installed command and server version. Only the server owner can change programs.");}
    finally{wait(false);}
  };
  const copy=(id:string)=>void navigator.clipboard.writeText(mcpSetup(id)).then(()=>note("Copied setup for the Based CLI on this computer."),()=>note("Clipboard unavailable."));
  const row=(p:Entry,custom:boolean)=><li className="row" key={p.id}>
    <div className="grow"><strong>{p.name}</strong><p className="t-desc">{custom?"Added":p.enabled?"Enabled":p.installed?"Installed":"Not found"} · {[p.command,...p.args].join(" ")}</p>
    {p.id === "antigravity-acp" && !p.installed && <p className="t-desc">Install Google Antigravity CLI on {connection.source === "local" ? "this Mac" : "your server"} and run agy login there.</p>}</div>
    <BasedButton label="Copy setup" ariaLabel={"Copy setup for "+p.name} onClick={()=>copy(p.id)}/>
    {custom?<BasedButton label="Remove" disabled={busy} onClick={()=>void load("remove",{id:p.id})}/>:p.installed&&!p.enabled?
      <BasedButton label="Enable" disabled={busy} onClick={()=>void load("enable",{id:p.id})}/>:null}
  </li>;
  return <>
    <div className="ai-actions"><BasedButton label={data?"Hide agent programs":"Agent programs"} busy={busy} onClick={()=>data?set(undefined):void load()}/></div>
    {msg?<p role="status">{msg}</p>:null}
    {data?<><p>{connection.source === "local" ? "This Mac" : "Your server"} · Install and sign in on this computer. Only enable programs you trust. Choose them in Chat or Coding. Copy setup connects an MCP client to the Based CLI.</p>
      <BasedField label="Find a program" value={query} onChange={filter}/>
      <ul className="group lines">{data.available.filter(p=>(p.name+" "+p.command).toLowerCase().includes(query.toLowerCase())).sort((a,b)=>Number(b.installed)-Number(a.installed)).map(p=>row(p,false))}</ul>
      <h3>Custom ACP programs</h3>
      <ul className="group lines">{data.added.map(p=>row(p,true))}</ul>
      <BasedField label="Program name" value={name} onChange={rename}/>
      <BasedField label="Installed command and arguments" placeholder="my-agent --acp" value={command} onChange={configure}/>
      <BasedButton label="Add program" disabled={busy||!name.trim()||!command.trim()} onClick={()=>{const [exe,...args]=command.trim().split(/\s+/);void load("add",{name,command:exe,args});}}/>
    </>:null}
  </>;
}
