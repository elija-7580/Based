// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zusammenfassung eines CPU-Profils von bench/load.ts --profile <ordner>: node bench/profile.mjs <ordner> [ab-sekunde] [bis-sekunde]
import fs from "node:fs";
const dir=process.argv[2]; const f=fs.readdirSync(dir).filter(x=>x.endsWith(".cpuprofile")).map(x=>dir+"/"+x).sort((a,b)=>fs.statSync(b).size-fs.statSync(a).size)[0];
const p=JSON.parse(fs.readFileSync(f)); const from=+(process.argv[3]??0), to=+(process.argv[4]??1e9);
const self=new Map(); let t=p.startTime; for(let i=0;i<p.samples.length;i++){t+=p.timeDeltas[i]; const s=(t-p.startTime)/1e6; if(s<from||s>to)continue; self.set(p.samples[i],(self.get(p.samples[i])??0)+p.timeDeltas[i]/1000);}
const by=new Map(p.nodes.map(n=>[n.id,n])); const parent=new Map(); for(const n of p.nodes)for(const c of n.children??[])parent.set(c,n.id);
const name=n=>n.callFrame.functionName+" "+n.callFrame.url.split("/").slice(-3).join("/")+":"+(n.callFrame.lineNumber+1);
const S=new Map(),T=new Map();
for(const [id,ms] of self){S.set(name(by.get(id)),(S.get(name(by.get(id)))??0)+ms); const seen=new Set(); let k=id; while(k!==undefined){const nm=name(by.get(k)); if(!seen.has(nm)){seen.add(nm);T.set(nm,(T.get(nm)??0)+ms);} k=parent.get(k);}}
const top=(m,n)=>[...m].sort((a,b)=>b[1]-a[1]).slice(0,n).forEach(([k,v])=>console.log(v.toFixed(0).padStart(7),k));
console.log("SELF");top(S,30);console.log("TOTAL");top(T,75);
