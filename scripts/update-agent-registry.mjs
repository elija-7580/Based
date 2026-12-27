// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Extract public metadata only. Review diffs before shipping. No installation or archive downloads.
import {readFile,writeFile} from "node:fs/promises";
import {basename} from "node:path";
const url="https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const data=process.argv[2]?JSON.parse(await readFile(process.argv[2],"utf8")):await (await fetch(url,{redirect:"error"})).json();
const aliases={gemini:"gemini","gitlab-duo":"duo",poolside:"pool","qwen-code":"qwen","github-copilot-cli":"copilot"};
const entries=data.agents.map(({id,name,distribution:d})=>{
  const dist=d.binary?.["darwin-aarch64"]??d.binary?.["linux-x86_64"]??d.npx??d.uvx;
  const command=aliases[id]??basename(dist.cmd??dist.package.split("/").pop().split(/@|==/)[0]);
  const args=dist.args??[];
  if(![command,id,...args].every(x=>/^[\w.=-]{1,70}$/.test(x)) || !/^[\w-]/.test(command))throw Error(id);
  return {id,name,command,args};
});
await writeFile(new URL("../apps/server/src/agent-registry.ts",import.meta.url),
  "// SPDX-License-Identifier: AGPL-3.0-or-later\n// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich\n// Command index derived from "+url+" by scripts/update-agent-registry.mjs\nexport const registry = [\n"+entries.map(v=>"  "+JSON.stringify(v)+",").join("\n")+"\n];\n");
