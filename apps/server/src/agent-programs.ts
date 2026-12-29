// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureRuntimeDir } from "./runtime-accounts.js";
import { CodingError, secretInArguments, type AgentDefinition, type CodingSessions } from "@based/brain";
import { which } from "@based/brain/acp-node";
import { VersionSchedule } from "./version-schedule.js";
import { programVersions } from "./program-versions.js";
import { registry } from "./agent-registry.js";
import { createLogger } from "./log.js";
import type { CodingHost } from "./plan-backend.js";
import { error,json,type Router } from "./router.js";

type Program={id:string;name:string;command:string;args:string[]};
function checked(raw:unknown) {
  const x=raw as Program;
  if(!x || typeof x.name!=="string" || !x.name.trim() || x.name.length>64 || typeof x.command!=="string" ||
    !/^[a-zA-Z0-9][\w.-]{0,80}$/.test(x.command) || /^(?:[a-z]*sh|cmd|powershell|pwsh|node|python\d*|perl|ruby|npx|npm|pnpm|uvx|bunx|env|osascript)(\.exe)?$/i.test(x.command) ||
    !Array.isArray(x.args) || x.args.length>12 || x.args.some(a=>typeof a!=="string"||!/^[-\w.=]{1,80}$/.test(a)) || secretInArguments(x.args))
      throw new CodingError("Use an installed ACP executable and plain arguments without secrets.",400);
  return {command:x.command,args:x.args,name:x.name.trim()};
}

export class AgentPrograms {
  private rows:Program[];
  private file:string;
  private readOnly = false;
  constructor(private coding:CodingSessions,private host:CodingHost,private root:string){
    this.file=join(root,"programs.json");
    this.rows = this.load();
    coding.additional=():AgentDefinition[]=>this.rows.map(p=>({id:p.id,...checked(p),env:{},icon:"",enabled:true,note:"Enabled by the owner."}));
  }
  private load(): Program[] {
    if (!existsSync(this.file)) return [];
    let regular = false;
    try {
      regular = lstatSync(this.root).isDirectory() && lstatSync(this.file).isFile();
      if (!regular) throw Error();
      const rows: Program[] = JSON.parse(readFileSync(this.file, "utf8"));
      if (!Array.isArray(rows) || new Set(rows.map(r => r.id)).size !== rows.length) throw Error();
      for (const row of rows) {
        checked(row);
        if (typeof row.id !== "string" || !/^program-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.id)) throw Error();
      }
      return rows;
    } catch {
      const backup = "programs.json.unreadable-" + randomUUID();
      try {
        if (!regular) throw Error();
        renameSync(this.file, join(this.root, backup));
      } catch {
        this.readOnly = true;
        createLogger().warning("Could not move unreadable programs.json. Program changes are disabled.");
        return [];
      }
      createLogger().warning("Moved unreadable programs.json. Starting without custom programs.", { backup });
      return [];
    }
  }
  private async installedProgram(entry: Program) {
    if (entry.id === "antigravity-acp" && await which("agy", this.host.env)) return { ...entry, command: "agy" };
    return entry;
  }
  async list(){
    const enabled=this.coding.agents();
    const available=await Promise.all(registry.map(async entry => {
      const r = await this.installedProgram(entry);
      return {...r, installed:!!await which(r.command,this.host.env), enabled:enabled.some(e=>e.command===r.command)};
    }));
    return {available,added:this.rows};
  }
  async change(action:string,raw:unknown){
    if (this.readOnly) throw new CodingError("Check programs.json and restart before changing programs.", 409);
    const id=(raw as Program)?.id;
    let next:Program[];
    if(action==="remove"){
      if(!this.rows.some(r=>r.id===id))throw new CodingError("Choose a saved program.",404);
      next=this.rows.filter(p=>p.id!==id);
    }else{
      const entry = action === "enable" && registry.find(r => r.id === id);
      const item=checked(entry ? await this.installedProgram(entry) : action==="add"?raw:null);
      if(!await which(item.command,this.host.env))throw new CodingError("Install the program on the server first.",409);
      if(this.coding.agents().some(p=>p.command===item.command))throw new CodingError("Already enabled.",409);
      next=[...this.rows,{...item,id:"program-"+randomUUID()}];
    }
    ensureRuntimeDir(this.coding, this.root);
    const tmp=join(this.root,randomUUID());
    writeFileSync(tmp,JSON.stringify(next),{flag:"wx",mode:0o600});
    renameSync(tmp,this.file);
    this.rows=next;
    return this.list();
  }
}
export function registerPrograms(router:Router,coding:CodingSessions,host:CodingHost,root:string){
  const programs=new AgentPrograms(coding,host,root);
  const marker = join(root, "program-check.json");
  function readNext() {
    if (!existsSync(marker)) return null;
    ensureRuntimeDir(coding, root);
    const file = lstatSync(marker);
    if (!file.isFile() || file.size > 128 || file.uid !== process.getuid?.() || (file.mode & 0o077)) throw Error();
    const value = JSON.parse(readFileSync(marker, "utf8"));
    if (value === null || (Number.isSafeInteger(value) && value > 0)) return value as number | null;
    throw Error();
  }
  let saved: number | null = null;
  let invalid = false;
  try { saved = readNext(); } catch { invalid = true; }
  const schedule = new VersionSchedule(saved, next => {
    ensureRuntimeDir(coding, root);
    if (invalid || readNext() !== saved) throw Error();
    const tmp = join(root, randomUUID());
    writeFileSync(tmp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
    renameSync(tmp, marker);
    saved = next;
  }, () => programVersions(host.env));

  router.add("POST", "/coding/program-versions", async ({ caller }) => {
    if (caller?.kind !== "owner") return error("Owner access required", 403);
    return json(await schedule.check());
  }, { bodyLimit: 128 });
  for (const method of ["GET", "POST"] as const) router.add(method, "/coding/program-check", async ({ caller, body }) => {
    if (caller?.kind !== "owner") return error("Owner access required", 403);
    if (invalid) return error("Check the private program settings on this computer.", 409);
    if (method === "POST") {
      let data;
      try { data = JSON.parse(body.toString()); } catch { return error("Choose a check setting.", 400); }
      if (typeof data?.enabled !== "boolean") return error("Choose a check setting.", 400);
      try { schedule.configure(data.enabled); } catch { return error("Check the private program settings on this computer.", 409); }
    }
    return json(schedule.state());
  }, { bodyLimit: 128 });
  for(const method of ["GET","POST"] as const)router.add(method,"/coding/programs",async({body,caller})=>{
    if(caller?.kind!=="owner")return error("Owner access required",403);
    try{
      if(method==="GET")return json(await programs.list());
      const {action,program}=JSON.parse(body.toString());
      return json(await programs.change(action,program));
    }catch(e){return e instanceof CodingError?error(e.message,e.status):error("Check the program settings.",400);}
  },{bodyLimit:2048});
  return () => schedule.dispose();
}
