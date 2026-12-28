// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { runtimeRequest } from "./Accounts.js";
import { codingModelFor, useCodingConnection } from "./connection.js";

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
export function Programs(){
  const {connection}=useCodingConnection();
  const [data,set]=useState<Data>();
  const [query,filter]=useState("");
  const [name,rename]=useState("");
  const [command,configure]=useState("");
  const [msg,note]=useState("");
  const [busy,wait]=useState(false);
  if(!connection)return null;
  const load=async(action?:string,program?:unknown)=>{
    wait(true);note("");
    try{
      set(await runtimeRequest<Data>(connection,"programs",action?{action,program}:undefined));
      if(action){await codingModelFor(connection).refreshAgents();note("Saved. Choose a program in Coding to start a session.");}
    }catch{note("Check the installed command and server version. Only the server owner can change programs.");}
    finally{wait(false);}
  };
  const copy=(id:string)=>void navigator.clipboard.writeText(mcpSetup(id)).then(()=>note("Copied setup for the Based CLI on this computer."),()=>note("Clipboard unavailable."));
  const row=(p:Entry,custom:boolean)=><li className="row" key={p.id}>
    <div className="grow"><strong>{p.name}</strong><p className="t-desc">{custom?"Added":p.enabled?"Enabled":p.installed?"Installed":"Not found"} · {[p.command,...p.args].join(" ")}</p></div>
    <BasedButton label="Copy setup" ariaLabel={"Copy setup for "+p.name} onClick={()=>copy(p.id)}/>
    {custom?<BasedButton label="Remove" disabled={busy} onClick={()=>void load("remove",{id:p.id})}/>:p.installed&&!p.enabled?
      <BasedButton label="Enable" disabled={busy} onClick={()=>void load("enable",{id:p.id})}/>:null}
  </li>;
  return <section aria-label="Agent programs">
    <div className="ai-actions"><BasedButton label={data?"Hide agent programs":"Agent programs"} busy={busy} onClick={()=>data?set(undefined):void load()}/></div>
    {msg?<p role="status">{msg}</p>:null}
    {data?<><p>Only add programs you trust on the server. Enabling one makes it available in Coding. Copy setup lets a program take your tasks from Based and report back. Run it in Terminal where the based command is installed. For other client formats use based mcp as the command.</p>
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
  </section>;
}
