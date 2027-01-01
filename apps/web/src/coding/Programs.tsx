// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import { BasedButton, BasedField, BasedPicker } from "@based/ui/astryx";
import { copyText } from "../shell/copyText.js";
import { runtimeRequest } from "./Accounts.js";
import type { AiConfig } from "../chat/aiConfig.js";
import type { ProgramHost } from "../chat/cliPrograms.js";

type Entry={id:string;name:string;command:string;args:string[];installed?:boolean;enabled?:boolean};
type Data={available:Entry[];added:Entry[]};
export function mcpSetup(id:string){
  if(id==="claude-acp")return "based connect claude";
  if(id==="codex-acp")return "based connect codex";
  if(id==="opencode"||id==="opencode-v2")return "based connect opencode";
  return JSON.stringify({mcpServers:{based:{command:"based",args:["mcp"]}}},null,2);
}
/** „"/Pfad/Mein Agent/app" --acp“ → Programm und Argumente. Leerzeichen in Anführungszeichen oder nach „\\“ trennen nicht. `undefined`: ein Anführungszeichen ist offen. */
export function splitCommand(line:string):string[]|undefined{
  const out:string[]=[];
  let word:string|undefined,quote="";
  for(let i=0;i<line.length;i++){
    const c=line[i]!;
    if(quote){if(c===quote)quote="";else word+=c;}
    else if(c==='"'||c==="'"){quote=c;word??="";}
    else if(c==="\\"&&line[i+1]===" "){word=(word??"")+" ";i++;}
    else if(/\s/.test(c)){if(word!==undefined)out.push(word);word=undefined;}
    else word=(word??"")+c;
  }
  if(quote)return undefined;
  if(word!==undefined)out.push(word);
  return out;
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
      if(action){await connection.runtime.refresh();note("Saved. Choose an enabled program in Chat.");}
    }catch{note("Check the installed command and server version. Only the server owner can change programs.");}
    finally{wait(false);}
  };
  const copy=(id:string)=>void copyText(mcpSetup(id)).then(ok=>note(ok?"Copied setup for the Based CLI on this computer.":"Clipboard unavailable."));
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
    {data?<><p>{connection.source === "local" ? "This Mac" : "Your server"} · Install and sign in on this computer. Only enable programs you trust. Choose them in Chat. Copy setup lets a program take your tasks from Based and report back. Run it in Terminal where the based command is installed. For other client formats use based mcp as the command.</p>
      <BasedField label="Find a program" value={query} onChange={filter}/>
      <ul className="group lines">{data.available.filter(p=>(p.name+" "+p.command).toLowerCase().includes(query.toLowerCase())).sort((a,b)=>Number(b.installed)-Number(a.installed)).map(p=>row(p,false))}</ul>
      <h3>Custom ACP programs</h3>
      <ul className="group lines">{data.added.map(p=>row(p,true))}</ul>
      <BasedField label="Program name" value={name} onChange={rename}/>
      <BasedField label="Installed command and arguments" placeholder="my-agent --acp" value={command} onChange={configure}/>
      <BasedButton label="Add program" disabled={busy||!name.trim()||!command.trim()} onClick={()=>{
        const words=splitCommand(command);
        if(!words?.[0])return note("Close the quotation mark around the path.");
        const [exe,...args]=words;
        void load("add",{name,command:exe,args});
      }}/>
    </>:null}
  </>;
}
